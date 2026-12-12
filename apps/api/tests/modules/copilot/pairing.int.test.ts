import type { CopilotMember, CopilotPairingCode } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  addMember,
  type CopilotBench,
  copilotBench,
  GROUP_A,
  LAURA,
  STRANGER,
} from '../../support/copilot'
import { cleanupTestData, type IntApp } from '../../support/int-app'
import { addMember as addTeamMember } from '../users/team.test-helper'

/*
 * CÓDIGO DE VINCULACIÓN del copiloto. Reproduce el caso real de producción: la persona
 * autorizada escribe por chat directo y Evolution entrega SOLO su LID (`remoteJid` …@lid, sin
 * alternos): sin código no se la reconoce (sigue el camino de clientes); con «COPILOTO 482913»
 * desde su WhatsApp queda conectada y desde ahí sus mensajes entran al copiloto. Más: vencido,
 * usado, de otra inmobiliaria, celular distinto, LID ya tomado, fuerza bruta, que el código nunca
 * quede en claro y los permisos de la ruta.
 */

let b: CopilotBench
const OWNER_PHONE = '+573101112153'
const OWNER_LID = '156100000000070'
const ownerJid = `${OWNER_LID}@lid`
let owner: CopilotMember

/** Mensaje directo que llega SOLO con el LID (sin celular), como en producción. */
const byLid = (text: string, lid = OWNER_LID) =>
  b.msg(b.A, { isGroup: false, phone: null, lid, text })

async function code(memberId: string, client = b.A.client) {
  return client.post<CopilotPairingCode>(`/v1/tenant/copilot/members/${memberId}/pairing-code`)
}
async function leadsOf(tenantId: string) {
  const [r] = await b.t.admin<{ n: number }[]>`
    select count(*)::int as n from public.leads where tenant_id = ${tenantId}`
  return r?.n ?? 0
}
async function member(id: string) {
  const [r] = await b.t.admin<{ lid: string | null; phone: string | null }[]>`
    select lid, phone from public.copilot_members where id = ${id}`
  return r
}
async function steps(step: string) {
  return b.t.admin<{ details: Record<string, unknown> }[]>`
    select details from public.monitor_process_logs
    where tenant_id = ${b.A.tenantId} and step = ${step} order by logged_at, id`
}
/** Ninguna tabla guarda el código en claro (bitácora, monitor, auditoría, códigos, mensajes). */
async function leaks(plain: string) {
  const [r] = await b.t.admin<{ n: number }[]>`
    select (
      (select count(*) from public.copilot_messages where coalesce(text, '') like ${`%${plain}%`})
      + (select count(*) from public.monitor_process_logs where details::text like ${`%${plain}%`})
      + (select count(*) from public.audit_log where coalesce(diff::text, '') like ${`%${plain}%`})
      + (select count(*) from public.copilot_pairing_codes where code_hash like ${`%${plain}%`})
      + (select count(*) from public.messages where coalesce(content, '') like ${`%${plain}%`})
    )::int as n`
  return r?.n ?? 0
}

beforeAll(async () => {
  b = await copilotBench()
  owner = await addMember(b.A.client, { name: 'Dueño', phone: OWNER_PHONE, canEdit: true })
})

afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

beforeEach(async () => {
  b.provider.clear()
  b.copilot.runs.splice(0)
  b.t.queue.clear()
  await b.t
    .su`delete from public.copilot_messages where tenant_id in (${b.A.tenantId}, ${b.B.tenantId})`
  await b.t
    .admin`delete from public.monitor_process_logs where tenant_id in (${b.A.tenantId}, ${b.B.tenantId})`
})

describe('caso real: WhatsApp que llega solo con LID', () => {
  it('sin conectar no se reconoce; con el código queda conectado y «¿qué tiene el 101?» entra al copiloto', async () => {
    // Antes: el mensaje sigue el camino de clientes (no se puede distinguir de un cliente).
    await b.receive(byLid('hola'))
    expect(b.copilot.runs).toHaveLength(0)
    const leadsBefore = await leadsOf(b.A.tenantId)
    expect(leadsBefore).toBe(1)

    const res = await code(owner.id)
    expect(res.status).toBe(201)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const c = res.body.data
    expect(c).toMatchObject({ memberId: owner.id, memberName: 'Dueño', linePhone: b.A.line })
    expect(c.code).toMatch(/^\d{6}$/)
    expect(c.message).toBe(`COPILOTO ${c.code}`)

    b.provider.clear()
    await b.receive(byLid(`  copiloto   ${c.code} `))
    const reply = b.said(ownerJid)
    expect(reply).toHaveLength(1)
    expect(reply[0]).toMatch(/^Listo, Dueño: ya te reconozco\./)
    // ayuda por temas (consulta + cambio por tema).
    expect(reply[0]).toContain('*Apartamentos y fotos*')
    expect(reply[0]).toContain('«cambia las habitaciones del 101 a 2»')
    expect(reply[0]).toContain('SÍ')
    expect(reply[0]).not.toContain(c.code)
    // Ni lead nuevo, ni IA, ni texto guardado; queda el LID en la persona.
    expect(await leadsOf(b.A.tenantId)).toBe(leadsBefore)
    expect(b.copilot.runs).toHaveLength(0)
    expect(await leaks(c.code)).toBe(0)
    expect((await member(owner.id))?.lid).toBe(OWNER_LID)
    const [audit] = await b.t.admin<{ diff: Record<string, unknown> }[]>`
      select diff from public.audit_log where entity_id = ${owner.id}
        and action = 'copilot_member.paired'`
    expect(audit?.diff).toMatchObject({ name: 'Dueño', lid: 'anotado' })

    // Después: el mismo WhatsApp (solo LID, sin destino en Avisos) entra al copiloto.
    b.copilot.reply = () => ({ intent: 'answer', text: 'El 101 tiene 2 habitaciones.' })
    await b.receive(byLid('¿qué tiene el 101?'))
    expect(b.copilot.runs).toHaveLength(1)
    expect(b.copilot.runs[0]?.message.text).toBe('¿qué tiene el 101?')
    expect(b.said(ownerJid).at(-1)).toBe('El 101 tiene 2 habitaciones.')
    expect(await leadsOf(b.A.tenantId)).toBe(leadsBefore)
  })

  it('un código usado no vuelve a servir (ni desde otro WhatsApp)', async () => {
    const c = (await code(owner.id)).body.data
    await b.receive(byLid(`COPILOTO ${c.code}`))
    await b.receive(byLid(`COPILOTO ${c.code}`, '777000000000001'))
    expect(b.said('777000000000001@lid')).toEqual([
      'Ese código no es válido o ya venció. Pide uno nuevo en la plataforma.',
    ])
    expect((await steps('copilot_error')).map((s) => s.details.code)).toEqual(['pairing_invalid'])
  })
})

describe('códigos que no sirven', () => {
  it('vencido (15 min), de otra inmobiliaria o reemplazado por uno nuevo', async () => {
    const lid = '777000000000002'
    const old = (await code(owner.id)).body.data
    const fresh = (await code(owner.id)).body.data
    await b.receive(byLid(`COPILOTO ${old.code}`, lid))
    const B = await addMember(b.B.client, { name: 'De B', phone: '+573001119999' })
    const foreign = (await code(B.id, b.B.client)).body.data
    await b.receive(byLid(`COPILOTO ${foreign.code}`, lid))
    b.clock.advance(16 * 60_000)
    await b.receive(byLid(`COPILOTO ${fresh.code}`, lid))
    b.clock.advance(-16 * 60_000)
    expect(b.said(`${lid}@lid`)).toEqual(
      Array(3).fill('Ese código no es válido o ya venció. Pide uno nuevo en la plataforma.'),
    )
    expect((await member(owner.id))?.lid).toBe(OWNER_LID)
  })

  it('desde un celular distinto al de la persona: se rechaza y el código queda invalidado', async () => {
    const c = (await code(owner.id)).body.data
    await b.receive(b.msg(b.A, { isGroup: false, phone: STRANGER, text: `COPILOTO ${c.code}` }))
    expect(b.said(STRANGER)[0]).toContain('no corresponde a este WhatsApp')
    const [row] = await b.t.admin<{ status: string }[]>`
      select status from public.copilot_pairing_codes where member_id = ${owner.id}
      order by created_at desc limit 1`
    expect(row?.status).toBe('revoked')
    expect(await leadsOf(b.A.tenantId)).toBe(1)
  })

  it('un LID que ya es de OTRA persona: no vincula y lo dice', async () => {
    const ana = await addMember(b.A.client, { name: 'Ana', phone: '+573001110077' })
    const c = (await code(ana.id)).body.data
    await b.receive(byLid(`COPILOTO ${c.code}`))
    expect(b.said(ownerJid)[0]).toContain('ya está conectado a otra persona')
    expect((await member(ana.id))?.lid).toBeNull()
    expect((await steps('copilot_error')).map((s) => s.details.code)).toEqual(['pairing_taken'])
  })
})

describe('antifuerza bruta', () => {
  it('5 fallos por remitente por hora; después se ignora en silencio (queda en el monitor)', async () => {
    const lid = '777000000000003'
    for (let i = 0; i < 7; i++) await b.receive(byLid(`COPILOTO 00000${i}`, lid))
    expect(b.said(`${lid}@lid`)).toHaveLength(5)
    const ignored = await steps('copilot_ignored')
    expect(ignored.map((s) => s.details.code)).toEqual([
      'pairing_rate_limited',
      'pairing_rate_limited',
    ])
  })

  it('20 fallos por inmobiliaria por hora, aunque cambie el remitente', async () => {
    for (let i = 0; i < 21; i++) {
      await b.receive(byLid(`COPILOTO 1000${String(i).padStart(2, '0')}`, `8880000000${100 + i}`))
    }
    expect((await steps('copilot_error')).length).toBe(20)
    expect((await steps('copilot_ignored')).map((s) => s.details.code)).toEqual([
      'pairing_rate_limited',
    ])
    // El límite tampoco deja canjear un código correcto mientras dure.
    const ok = (await code(owner.id)).body.data
    await b.receive(byLid(`COPILOTO ${ok.code}`, '888000000099'))
    expect(b.said('888000000099@lid')).toEqual([])
  })
})

describe('en el grupo copiloto', () => {
  it('vale mencionando a la línea; sin mencionarla no hace nada', async () => {
    const pedro = await addMember(b.A.client, { name: 'Pedro', phone: '+573001110088' })
    const c = (await code(pedro.id)).body.data
    await b.receive(b.msg(b.A, { phone: null, lid: '999000000000088', text: `COPILOTO ${c.code}` }))
    expect(b.said(GROUP_A)).toEqual([])
    await b.receive(b.mention(b.A, `COPILOTO ${c.code}`, { phone: null, lid: '999000000000088' }))
    const said = b.said(GROUP_A)
    expect(said[0]).toMatch(/^Listo, Pedro: ya te reconozco\./)
    expect(said[0]).toContain('mencionándome')
    // Solo consultar: la ayuda no ofrece cambios.
    expect(said[0]).not.toContain('Cambios')
    expect((await member(pedro.id))?.lid).toBe('999000000000088')
  })
})

describe('rutas del panel', () => {
  it('solo el admin: asesor 403, «solo lectura» 404 (no ve Configuración), otra inmobiliaria 404', async () => {
    const agent = await addTeamMember(b.t as unknown as IntApp, b.A.client, 'agent')
    const ro = await addTeamMember(b.t as unknown as IntApp, b.A.client, 'read_only')
    expect((await code(owner.id, agent.client)).status).toBe(403)
    expect((await code(owner.id, ro.client)).status).toBe(404)
    expect((await code(owner.id, b.B.client)).status).toBe(404)
    const off = await addMember(b.A.client, {
      name: 'Apagada',
      phone: '+573001110066',
      status: 'excluded',
    })
    expect((await code(off.id)).status).toBe(409)
    // Auditado sin el código.
    const res = await code(owner.id)
    const [log] = await b.t.admin<{ diff: Record<string, unknown> }[]>`
      select diff from public.audit_log where entity_id = ${owner.id}
        and action = 'copilot_member.pairing_code' order by created_at desc limit 1`
    expect(log?.diff).toMatchObject({ name: 'Dueño' })
    expect(JSON.stringify(log)).not.toContain(res.body.data.code)
    expect(await leaks(res.body.data.code)).toBe(0)
  })
})

describe('ayuda sin IA', () => {
  it('«ayuda» y «qué puedes hacer»: respuesta fija según el nivel, sin llamar a la IA', async () => {
    await b.receive(b.mention(b.A, 'ayuda', { phone: LAURA }))
    expect(b.copilot.runs).toHaveLength(0)
    expect(b.said(GROUP_A)).toEqual([])
    await addMember(b.A.client, { name: 'Laura', phone: LAURA, canEdit: true })
    await b.receive(b.mention(b.A, '¿Qué puedes hacer?', { phone: LAURA }))
    const edit = b.said(GROUP_A).at(-1) ?? ''
    expect(edit).toContain('«cambia las habitaciones del 101 a 2»')
    expect(edit).toContain('*Apartamentos y fotos*')
    expect(edit).toContain('Pídeme lo que necesites en tus palabras.')
    // En grupo el SÍ debe citar el resumen (auditoría A2).
    expect(edit).toContain('respondes *SÍ* citando ese resumen (10 min)')
    // Con los permisos efectivos (sin usuario vinculado = asesor): citas y leads sí se ofrecen.
    expect(edit).toContain('agéndale a Daniel')
    expect(edit).toContain('mencionándome')
    // Sin usuario vinculado: tomar chats y escalaciones no se ofrecen (no existen para ella).
    expect(edit).not.toContain('tomo el chat')
    expect(b.copilot.runs).toHaveLength(0)
    await addMember(b.A.client, { name: 'Consulta', phone: '+573001110055' })
    await b.receive(b.mention(b.A, 'menú', { phone: '+573001110055' }))
    const query = b.said(GROUP_A).at(-1) ?? ''
    expect(query).toContain('«¿qué tiene el 101?»')
    expect(query).toContain('Solo consultar')
    expect(query).not.toContain('Cambios')
    expect(b.copilot.runs).toHaveLength(0)
  })
})
