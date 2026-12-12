import type { CopilotConfig } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  ANA,
  addMember,
  type CopilotBench,
  copilotBench,
  GROUP_A,
  LAURA,
  STRANGER,
} from '../../support/copilot'
import { cleanupTestData } from '../../support/int-app'

/*
 * FILTROS del copiloto, ANTES de la IA: sin mención, grupo sin registrar, persona no
 * autorizada, excluida o con LID desconocido → se descarta sin llamar a la IA, sin guardar el texto,
 * sin leads ni chats y sin descargar fotos. Solo la persona autorizada que lo menciona llega a la IA.
 */

let b: CopilotBench

async function texts(tenantId: string) {
  return b.t.admin<{ text: string | null; reason: string | null; sender_phone: string | null }[]>`
    select text, reason, sender_phone from public.copilot_messages
    where tenant_id = ${tenantId} and direction = 'in' order by created_at`
}
async function leadsOf(tenantId: string) {
  const [r] = await b.t.admin<{ n: number }[]>`
    select count(*)::int as n from public.leads where tenant_id = ${tenantId}`
  return r?.n ?? 0
}
async function ignored(tenantId: string) {
  return b.t.admin<{ details: Record<string, unknown> }[]>`
    select details from public.monitor_process_logs
    where tenant_id = ${tenantId} and step = 'copilot_ignored' order by logged_at, id`
}

beforeAll(async () => {
  b = await copilotBench()
  await addMember(b.A.client, { name: 'Laura', phone: LAURA, canEdit: true })
  await addMember(b.A.client, { name: 'Ana excluida', phone: ANA, status: 'excluded' })
})

afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

beforeEach(async () => {
  b.provider.clear()
  b.copilot.runs.splice(0)
  b.downloads.splice(0)
  b.t.queue.clear()
  await b.t
    .su`delete from public.copilot_messages where tenant_id in (${b.A.tenantId}, ${b.B.tenantId})`
  await b.t
    .admin`delete from public.monitor_process_logs where tenant_id in (${b.A.tenantId}, ${b.B.tenantId})`
})

describe('filtros antes de la IA', () => {
  it('sin mención ni respuesta a la línea: se descarta sin IA ni texto guardado', async () => {
    await b.receive(b.msg(b.A, { text: 'Buenos días equipo, hoy hay reunión' }))
    expect(b.copilot.runs).toHaveLength(0)
    expect(await texts(b.A.tenantId)).toEqual([])
    expect(await leadsOf(b.A.tenantId)).toBe(0)
    const logs = await ignored(b.A.tenantId)
    expect(logs.map((l) => l.details.reason)).toEqual(['not_addressed'])
    // Solo metadatos: nunca el texto.
    expect(JSON.stringify(logs)).not.toContain('reunión')
  })

  it('grupo sin registrar: no es del copiloto (como cualquier grupo, sin lead)', async () => {
    await b.receive(b.mention(b.A, 'ajusta el 101', { replyTo: '120363000000000999@g.us' }))
    expect(b.copilot.runs).toHaveLength(0)
    expect(await texts(b.A.tenantId)).toEqual([])
    expect(await leadsOf(b.A.tenantId)).toBe(0)
  })

  it('persona no autorizada: se descarta sin IA; queda quién fue (sin texto) para autorizarla', async () => {
    await b.receive(b.mention(b.A, 'muéstrame los apartamentos', { phone: STRANGER }))
    expect(b.copilot.runs).toHaveLength(0)
    expect(b.said(GROUP_A)).toEqual([])
    expect(await texts(b.A.tenantId)).toEqual([
      { text: null, reason: 'unknown_sender', sender_phone: STRANGER },
    ])
    const logs = await ignored(b.A.tenantId)
    expect(logs[0]?.details).toMatchObject({ reason: 'unknown_sender' })
    expect(JSON.stringify(logs)).not.toContain(STRANGER)
    const cfg = await b.A.client.get<CopilotConfig>('/v1/tenant/copilot')
    expect(cfg.body.data.unknownSenders).toMatchObject([{ phone: STRANGER, attempts: 1 }])
    expect(cfg.body.data.hasTargets).toBe(true)
  })

  it('persona excluida o con LID desconocido: falla cerrada, sin IA', async () => {
    await b.receive(b.mention(b.A, 'hola', { phone: ANA }))
    await b.receive(b.mention(b.A, 'hola', { phone: null, lid: '998877665544' }))
    expect(b.copilot.runs).toHaveLength(0)
    expect((await ignored(b.A.tenantId)).map((l) => l.details.reason)).toEqual([
      'excluded',
      'unknown_sender',
    ])
  })

  it('fotos de quien no está autorizado: no se descargan ni se guardan', async () => {
    await b.receive(
      b.msg(b.A, {
        phone: STRANGER,
        type: 'image',
        text: '',
        mediaRef: { id: 'IMG-X', mimeType: 'image/jpeg' },
      }),
    )
    expect(b.downloads).toEqual([])
    expect(b.copilot.runs).toHaveLength(0)
    const rows = await b.t.admin<{ n: number }[]>`
      select count(*)::int as n from public.copilot_messages where media is not null`
    expect(rows[0]?.n).toBe(0)
  })

  it('persona autorizada que lo menciona: llega a la IA con el contexto de SU inmobiliaria', async () => {
    await b.t
      .admin`insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state)
      values (${b.A.tenantId}, 'Apto 101 Mirador del Parque', 'apartment', 'sale', 300000000, 'Chía', 'Cundinamarca'),
             (${b.B.tenantId}, 'Casa ajena de B', 'house', 'sale', 900000000, 'Chía', 'Cundinamarca')`
    b.copilot.reply = () => ({ intent: 'answer', text: 'El 101 tiene 0 habitaciones registradas.' })
    await b.receive(b.mention(b.A, '¿qué tiene el 101?'))
    expect(b.copilot.runs).toHaveLength(1)
    const req = b.copilot.runs[0]
    expect(req?.tenant.id).toBe(b.A.tenantId)
    expect(req?.message.text).toBe('¿qué tiene el 101?')
    const titles = (req?.properties ?? []).map((p) => p.title)
    expect(titles).toContain('Apto 101 Mirador del Parque')
    expect(titles).not.toContain('Casa ajena de B')
    expect(b.said(GROUP_A)).toEqual(['El 101 tiene 0 habitaciones registradas.'])
    expect(await leadsOf(b.A.tenantId)).toBe(0)
  })

  it('aislamiento: la misma persona en el grupo de OTRA inmobiliaria no está autorizada allí', async () => {
    await b.receive(b.mention(b.B, '¿qué apartamentos hay?', { phone: LAURA }))
    expect(b.copilot.runs).toHaveLength(0)
    expect((await ignored(b.B.tenantId)).map((l) => l.details.reason)).toEqual(['unknown_sender'])
  })

  it('respuesta (cita) a un mensaje del copiloto: también lo despierta y aprende el LID de la línea', async () => {
    b.copilot.reply = () => ({ intent: 'answer', text: 'Con gusto.' })
    await b.receive(b.mention(b.A, 'hola'))
    const [out] = await b.t.admin<{ provider_message_id: string }[]>`
      select provider_message_id from public.copilot_messages
      where tenant_id = ${b.A.tenantId} and direction = 'out' order by created_at desc limit 1`
    b.copilot.runs.splice(0)
    await b.receive(
      b.msg(b.A, {
        text: 'gracias, ¿y el precio?',
        quotedId: out?.provider_message_id,
        quotedParticipant: '777000111222@lid',
      }),
    )
    expect(b.copilot.runs).toHaveLength(1)
    const [ch] = await b.t.admin<{ self_lid: string | null }[]>`
      select self_lid from public.whatsapp_channels where id = ${b.A.channelId}`
    expect(ch?.self_lid).toBe('777000111222')
    // Con el LID aprendido, una mención por LID también cuenta.
    b.copilot.runs.splice(0)
    await b.receive(b.msg(b.A, { text: '@777000111222 hola', mentions: ['777000111222@lid'] }))
    expect(b.copilot.runs).toHaveLength(1)
  })

  it('límite por persona: pasado el tope del minuto se descarta sin IA', async () => {
    b.copilot.reply = () => ({ intent: 'answer', text: 'ok' })
    for (let i = 0; i < 7; i++) await b.receive(b.mention(b.A, `consulta ${i}`))
    expect(b.copilot.runs).toHaveLength(6)
    expect((await ignored(b.A.tenantId)).map((l) => l.details.reason)).toEqual(['rate_limited'])
  })

  it('la IA falla: se lo dice a la persona (nunca silencio) y queda con su código', async () => {
    b.copilot.reply = () => new Error('caída')
    await b.receive(b.mention(b.A, 'hola'))
    expect(b.said(GROUP_A).at(-1)).toContain('la IA no está respondiendo')
    const [log] = await b.t.admin<{ details: { code: string } }[]>`
      select details from public.monitor_process_logs
      where tenant_id = ${b.A.tenantId} and step = 'copilot_error'`
    expect(log?.details.code).toBe('ai_unavailable')
  })
})

describe('chat directo (se reconoce por la persona, sin destino)', () => {
  it('persona autorizada: le escribe a la línea sin registrar su celular en Avisos; no crea lead', async () => {
    b.copilot.reply = () => ({ intent: 'answer', text: 'Hola Laura' })
    await b.receive(b.msg(b.A, { isGroup: false, text: 'hola' }))
    expect(b.copilot.runs).toHaveLength(1)
    expect(b.said(LAURA)).toEqual(['Hola Laura'])
    expect(await leadsOf(b.A.tenantId)).toBe(0)
  })

  it('el tema «Copiloto» ya no se guarda en un celular de Avisos (solo en grupos)', async () => {
    const res = await b.A.client.post<{ topics: string[] }>('/v1/tenant/ai-alerts/targets', {
      kind: 'whatsapp',
      value: STRANGER,
      topics: ['copilot', 'attention'],
    })
    expect(res.status).toBe(201)
    expect(res.body.data.topics).toEqual(['attention'])
  })

  it('quien NO está en la lista sigue el camino de clientes (no es del copiloto)', async () => {
    await b.receive(b.msg(b.A, { isGroup: false, phone: STRANGER, text: 'hola' }))
    expect(b.copilot.runs).toHaveLength(0)
    expect(await ignored(b.A.tenantId)).toEqual([])
    expect(await leadsOf(b.A.tenantId)).toBe(1)
  })
})

describe('identidad de la persona (celular y LID)', () => {
  const PHONE_X = '+573001110041'
  const LID_X = '41000041000041'
  async function memberRow(name: string) {
    const [r] = await b.t.admin<{ phone: string | null; lid: string | null }[]>`
      select phone, lid from public.copilot_members where tenant_id = ${b.A.tenantId} and name = ${name}`
    return r
  }

  it('una fila excluida por celular y otra autorizada por LID: queda EXCLUIDA', async () => {
    await addMember(b.A.client, {
      name: 'Excluida por celular',
      phone: PHONE_X,
      status: 'excluded',
    })
    await addMember(b.A.client, { name: 'Autorizada por LID', lid: LID_X, canEdit: true })
    b.copilot.reply = () => ({ intent: 'answer', text: 'hola' })
    await b.receive(b.mention(b.A, 'hola', { phone: PHONE_X, lid: LID_X }))
    expect(b.copilot.runs).toHaveLength(0)
    expect((await ignored(b.A.tenantId)).map((l) => l.details.reason)).toEqual(['excluded'])
  })

  it('dos personas autorizadas distintas (una por celular, otra por LID): ambiguous_member', async () => {
    await addMember(b.A.client, { name: 'Ana celular', phone: '+573001110042' })
    await addMember(b.A.client, { name: 'Ana LID', lid: '42000042000042' })
    await b.receive(b.mention(b.A, 'hola', { phone: '+573001110042', lid: '42000042000042' }))
    expect(b.copilot.runs).toHaveLength(0)
    expect((await ignored(b.A.tenantId)).map((l) => l.details.reason)).toEqual(['ambiguous_member'])
    // No aprendió nada: cada fila conserva solo lo suyo.
    expect(await memberRow('Ana celular')).toEqual({ phone: '+573001110042', lid: null })
    expect(await memberRow('Ana LID')).toEqual({ phone: null, lid: '42000042000042' })
  })

  it('una sola fila: atiende y aprende el LID que le faltaba', async () => {
    await addMember(b.A.client, { name: 'Pedro', phone: '+573001110043' })
    b.copilot.reply = () => ({ intent: 'answer', text: 'hola Pedro' })
    await b.receive(b.mention(b.A, 'hola', { phone: '+573001110043', lid: '43000043000043' }))
    expect(b.copilot.runs).toHaveLength(1)
    expect(await memberRow('Pedro')).toEqual({ phone: '+573001110043', lid: '43000043000043' })
  })
})
