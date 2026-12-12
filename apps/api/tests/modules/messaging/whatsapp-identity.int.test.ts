import { randomUUID } from 'node:crypto'
import type { LeadDetail } from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { JOB_NAMES } from '../../../src/integrations/runtime'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeAi,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../../src/integrations/testing'
import {
  type InboundMessage,
  parseEvolutionWebhook,
  parseMetaWebhook,
} from '../../../src/integrations/whatsapp'
import { systemActor } from '../../../src/modules/leads/merge-actor'
import { linkHiddenWhatsappNumber } from '../../../src/modules/leads/whatsapp-identity'
import { serializeInbound } from '../../../src/modules/messaging/pipeline'
import { mintTurnToken } from '../../../src/modules/messaging/turn-token'
import { type Client, cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * el CRM reconoce SIEMPRE a cada cliente de WhatsApp, escriba con el número visible, con el
 * número oculto (LID de Evolution) o con nombre de usuario (BSUID de Meta), por cualquier vía
 * del mismo número. Webhooks reales (forma de producción de Evolution v2.3.7) → pipeline → BD.
 */

const LID = '15612843692170'
const PHONE = '+573001239876'
const BSUID = 'CO.13491208655302741918'
const provider = fakeProvider('evolution')
const ai = fakeAi(() => ({ reply_text: '¡Hola! ¿En qué te ayudo?' }))
const clock = testClock()

let t: TestApp
let A: { client: Client; tenantId: string; channelId: string }
let B: { tenantId: string; channelId: string }
let seq = 0

function evolution(
  tenant: { tenantId: string; channelId: string },
  key: Record<string, unknown>,
  text = `hola ${++seq}`,
  pushName = 'Carolina',
): InboundMessage {
  const parsed = parseEvolutionWebhook({
    event: 'messages.upsert',
    data: {
      key: { id: `EVO-${++seq}-${Date.now()}`, fromMe: false, participant: '', ...key },
      pushName,
      message: { conversation: text },
      messageType: 'conversation',
      messageTimestamp: Math.floor(Date.now() / 1000),
    },
  })
  const m = parsed.messages[0]
  if (!m) throw new Error('sin mensaje')
  return { ...m, tenantId: tenant.tenantId, channelId: tenant.channelId }
}

function meta(
  tenant: { tenantId: string; channelId: string },
  sender: { phone?: string; bsuid: string; username?: string },
): InboundMessage {
  const waId = sender.phone?.slice(1)
  const parsed = parseMetaWebhook({
    entry: [
      {
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: '111' },
              contacts: [
                {
                  profile: {
                    name: 'Carolina',
                    ...(sender.username ? { username: sender.username } : {}),
                  },
                  user_id: sender.bsuid,
                  ...(waId ? { wa_id: waId } : {}),
                },
              ],
              messages: [
                {
                  id: `wamid.${++seq}`,
                  ...(waId ? { from: waId } : {}),
                  from_user_id: sender.bsuid,
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type: 'text',
                  text: { body: `hola por la API oficial ${seq}` },
                },
              ],
            },
          },
        ],
      },
    ],
  })
  const m = parsed.messages[0]
  if (!m) throw new Error('sin mensaje')
  return { ...m, tenantId: tenant.tenantId, channelId: tenant.channelId }
}

async function receive(m: InboundMessage) {
  await t.deps.integrations.queue.send(JOB_NAMES.inbound, { ...serializeInbound(m) })
  await t.queue.runAll((n) => n === JOB_NAMES.inbound)
}

async function flushReplies() {
  clock.set(new Date(Date.now() + 60_000))
  await t.queue.runAll((n) => n === JOB_NAMES.reply)
}

interface LeadDb {
  id: string
  phone: string | null
  whatsapp_lid: string | null
  whatsapp_bsuid: string | null
  name: string | null
  channel_handle: string | null
}

const leadsOf = (tenantId: string) =>
  t.admin<LeadDb[]>`select id, phone, whatsapp_lid, whatsapp_bsuid, name, channel_handle
    from public.leads where tenant_id = ${tenantId} order by created_at`

const messagesOf = async (leadId: string) =>
  (
    await t.admin<{ content: string }[]>`select m.content from public.messages m
      join public.conversations c on c.id = m.conversation_id
      where c.lead_id = ${leadId} and m.role = 'user' order by m.created_at`
  ).map((r) => r.content)

beforeAll(async () => {
  t = await buildTestApp({ provider, ai, clock })
  const a = await registerTenant(t.app)
  const b = await registerTenant(t.app)
  A = {
    client: a.client,
    tenantId: a.tenantId,
    channelId: await connectDefaultChannel(t, a.tenantId),
  }
  B = { tenantId: b.tenantId, channelId: await connectDefaultChannel(t, b.tenantId) }
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(async () => {
  provider.clear()
  ai.runs.splice(0)
  t.queue.clear()
  await t.admin`delete from public.leads where tenant_id in (${A.tenantId}, ${B.tenantId})`
})

describe('Identidad de WhatsApp en el pipeline', () => {
  it('@lid sin alterno → lead sin teléfono, con su LID; se le responde al JID y el mismo LID es el mismo lead', async () => {
    // Forma exacta de producción (Evolution v2.3.7): sin remoteJidAlt ni senderPn.
    await receive(
      evolution(A, { remoteJid: `${LID}@lid`, addressingMode: 'lid' }, 'Hola, vi un apto'),
    )
    let rows = await leadsOf(A.tenantId)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ phone: null, whatsapp_lid: LID, name: 'Carolina' })
    expect(rows.some((r) => r.phone?.startsWith('+lid'))).toBe(false)

    await flushReplies()
    expect(provider.sent.find((s) => s.kind === 'text')?.to).toBe(`${LID}@lid`)

    await receive(evolution(A, { remoteJid: `${LID}@lid`, addressingMode: 'lid' }, 'sigo aquí'))
    rows = await leadsOf(A.tenantId)
    expect(rows).toHaveLength(1)
    expect(await messagesOf(rows[0]?.id ?? '')).toEqual(['Hola, vi un apto', 'sigo aquí'])

    // La API y el panel: «número oculto», sin exponer el LID.
    const res = await A.client.get<LeadDetail>(`/v1/leads/${rows[0]?.id}`)
    expect(res.body.data.phone).toBeNull()
    expect(res.body.data.phoneHidden).toBe(true)
    expect(JSON.stringify(res.body)).not.toContain(LID)
    // Otra inmobiliaria con el mismo LID es otro cliente (aislamiento).
    expect(await leadsOf(B.tenantId)).toHaveLength(0)
  })

  it('después llega con remoteJidAlt → se completa el teléfono en el MISMO lead', async () => {
    await receive(evolution(A, { remoteJid: `${LID}@lid`, addressingMode: 'lid' }, 'primero'))
    await receive(
      evolution(
        A,
        { remoteJid: `${LID}@lid`, remoteJidAlt: `${PHONE.slice(1)}@s.whatsapp.net` },
        'segundo',
      ),
    )
    const rows = await leadsOf(A.tenantId)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ phone: PHONE, whatsapp_lid: LID })
    expect(await messagesOf(rows[0]?.id ?? '')).toEqual(['primero', 'segundo'])
  })

  it('ya existe un lead del portal con ese teléfono → se fusionan conservando todo el historial', async () => {
    const [web] = await t.admin<{ id: string }[]>`
      insert into public.leads (tenant_id, phone, name, source, status, notes)
      values (${A.tenantId}, ${PHONE}, 'Carolina Ruiz', 'web', 'qualified', 'Pidió info del apto 301')
      returning id`
    await receive(evolution(A, { remoteJid: `${LID}@lid` }, 'hola, soy yo del formulario'))
    expect(await leadsOf(A.tenantId)).toHaveLength(2)

    await receive(evolution(A, { remoteJid: `${LID}@lid`, senderPn: PHONE.slice(1) }, 'otra vez'))
    const rows = await leadsOf(A.tenantId)
    expect(rows).toHaveLength(1)
    // Queda el que ya tenía el teléfono (el del portal), ahora con el LID.
    expect(rows[0]).toMatchObject({
      id: web?.id,
      phone: PHONE,
      whatsapp_lid: LID,
      name: 'Carolina Ruiz',
    })
    expect(await messagesOf(web?.id ?? '')).toEqual(['hola, soy yo del formulario', 'otra vez'])
    const [merge] = await t.admin<{ merged_lead_id: string; merged_by: string | null }[]>`
      select merged_lead_id, merged_by from public.lead_merges where primary_lead_id = ${web?.id ?? ''}`
    expect(merge?.merged_by).toBeNull()
    const [audit] = await t.admin<{ actor_type: string; diff: { reason: string } }[]>`
      select actor_type, diff from public.audit_log
      where tenant_id = ${A.tenantId} and action = 'lead.merged' and entity_id = ${web?.id ?? ''}`
    expect(audit).toMatchObject({ actor_type: 'system', diff: { reason: 'whatsapp_identity' } })

    // Un mensaje viejo solo con el LID sigue llegando al lead unido.
    await receive(evolution(A, { remoteJid: `${LID}@lid` }, 'y por el LID'))
    expect(await leadsOf(A.tenantId)).toHaveLength(1)
  })

  it('el echo desde el celular (fromMe) a un chat @lid pausa al asistente', async () => {
    await receive(evolution(A, { remoteJid: `${LID}@lid` }, 'hola'))
    await flushReplies()
    await receive(
      evolution(A, { remoteJid: `${LID}@lid`, fromMe: true }, 'Hola, soy Laura, te atiendo yo'),
    )
    const [conv] = await t.admin<{ bot_paused: boolean; bot_paused_reason: string | null }[]>`
      select bot_paused, bot_paused_reason from public.conversations where tenant_id = ${A.tenantId}`
    expect(conv).toMatchObject({ bot_paused: true, bot_paused_reason: 'agent_reply' })
    // El senderPn de un mensaje propio puede ser el número de la inmobiliaria: no se usa.
    await receive(
      evolution(A, { remoteJid: `${LID}@lid`, fromMe: true, senderPn: '573110000000' }, 'ok'),
    )
    const rows = await leadsOf(A.tenantId)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.phone).toBeNull()
  })

  it('misma línea por dos vías (QR y API oficial): LID, BSUID y teléfono son el MISMO lead y la MISMA conversación', async () => {
    // QR: número oculto.
    await receive(evolution(A, { remoteJid: `${LID}@lid` }, 'por el QR'))
    // API oficial con nombre de usuario y SIN teléfono: aún no hay cómo unirlos (otro lead).
    await receive(meta(A, { bsuid: BSUID, username: 'caro.ruiz' }))
    expect(await leadsOf(A.tenantId)).toHaveLength(2)
    // La API oficial trae el teléfono con el BSUID → se completa ese lead.
    await receive(meta(A, { bsuid: BSUID, phone: PHONE }))
    // El QR trae el alterno: teléfono + LID → todo es el mismo cliente.
    await receive(
      evolution(A, { remoteJid: `${LID}@lid`, remoteJidAlt: `${PHONE.slice(1)}@s.whatsapp.net` }),
    )
    const rows = await leadsOf(A.tenantId)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      phone: PHONE,
      whatsapp_lid: LID,
      whatsapp_bsuid: BSUID,
      channel_handle: '@caro.ruiz',
    })
    const convs = await t.admin<{ id: string }[]>`
      select id from public.conversations where lead_id = ${rows[0]?.id ?? ''}
        and status in ('active', 'escalated')`
    expect(convs.length).toBeGreaterThanOrEqual(1)
    // Lo que llegue después por cualquiera de las tres identidades cae en ese lead.
    await receive(meta(A, { bsuid: BSUID }))
    await receive(evolution(A, { remoteJid: `${PHONE.slice(1)}@s.whatsapp.net` }))
    expect(await leadsOf(A.tenantId)).toHaveLength(1)
  })

  it('API oficial sin teléfono: se le responde a su BSUID', async () => {
    await receive(meta(A, { bsuid: BSUID, username: 'caro.ruiz' }))
    const rows = await leadsOf(A.tenantId)
    expect(rows[0]).toMatchObject({
      phone: null,
      whatsapp_bsuid: BSUID,
      channel_handle: '@caro.ruiz',
    })
    await flushReplies()
    expect(provider.sent.find((s) => s.kind === 'text')?.to).toBe(BSUID)
  })
})

describe('El número aparece por otra vía', () => {
  it('el asesor lo escribe en el panel → se guarda; si ya era de otro lead, ese se une a este', async () => {
    await receive(evolution(A, { remoteJid: `${LID}@lid` }, 'hola'))
    const [hidden] = await leadsOf(A.tenantId)
    const [web] = await t.admin<{ id: string }[]>`
      insert into public.leads (tenant_id, phone, name, source) values (${A.tenantId}, ${PHONE}, 'Caro (portal)', 'web')
      returning id`
    const res = await A.client.patch<LeadDetail>(`/v1/leads/${hidden?.id}`, { phone: PHONE })
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({ id: hidden?.id, phone: PHONE, phoneHidden: false })
    const rows = await leadsOf(A.tenantId)
    expect(rows.map((r) => r.id)).toEqual([hidden?.id])
    const [merge] = await t.admin<{ merged_lead_id: string }[]>`
      select merged_lead_id from public.lead_merges where primary_lead_id = ${hidden?.id ?? ''}`
    expect(merge?.merged_lead_id).toBe(web?.id)
  })

  it('el asistente lo guarda (actualizar_lead) con el rol del bot: une sin permisos de administrador', async () => {
    await receive(evolution(A, { remoteJid: `${LID}@lid` }, 'hola'))
    const [hidden] = await leadsOf(A.tenantId)
    await t.admin`insert into public.leads (tenant_id, phone, name, source)
      values (${A.tenantId}, ${PHONE}, 'Caro (portal)', 'web')`
    const out = await t.deps.data.withTenant(
      { tenantId: A.tenantId, userId: null, role: 'agent' },
      async (tx) => {
        const r = await linkHiddenWhatsappNumber(
          tx,
          systemActor(A.tenantId),
          hidden?.id ?? '',
          PHONE,
        )
        const [role] = await tx.execute<{ role: string }>(
          // El rol se restaura al terminar la fusión.
          sql`select current_setting('app.role', true) as role`,
        )
        return { r, role: role?.role }
      },
    )
    expect(out.role).toBe('agent')
    expect(out.r?.lead).toMatchObject({ id: hidden?.id, phone: PHONE, whatsappLid: LID })
    expect(await leadsOf(A.tenantId)).toHaveLength(1)
  })
})

/** `actualizar_lead` del asistente: la ruta real de la pasarela con el turno firmado. */
async function updateLead(tenantId: string, leadId: string, body: Record<string, unknown>) {
  const turn = mintTurnToken(
    t.deps.env.APP_ENCRYPTION_KEY,
    { tenantId, leadId, conversationId: randomUUID(), phone: '' },
    new Date(),
  )
  const res = await t.app.request('/internal/bot/update-lead', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${'s'.repeat(40)}`,
      'X-Tenant-Id': tenantId,
      'X-Bot-Turn': turn,
    },
    body: JSON.stringify({ tenant_id: tenantId, lead_id: leadId, ...body }),
  })
  expect(res.status).toBe(200)
}

describe('El nombre del perfil no llega al asistente', () => {
  it('pushName «Papi Chulo 69» → el equipo lo ve, la IA no; tras actualizar_lead la IA recibe «Laura Gómez»', async () => {
    await receive(
      evolution(A, { remoteJid: `${PHONE.slice(1)}@s.whatsapp.net` }, 'hola', 'Papi Chulo 69'),
    )
    const [lead] = await t.admin<
      { id: string; name: string; name_source: string; profile_name: string }[]
    >`select id, name, name_source, profile_name from public.leads where tenant_id = ${A.tenantId}`
    // El CRM lo sigue mostrando igual (lista, búsqueda, ficha): solo se marca su origen.
    expect(lead).toMatchObject({
      name: 'Papi Chulo 69',
      name_source: 'profile',
      profile_name: 'Papi Chulo 69',
    })
    await flushReplies()
    expect(ai.runs[0]?.lead?.name).toBeNull()
    expect(ai.runs[0]?.inbound.sender_name).toBeNull()
    expect(JSON.stringify(ai.runs[0])).not.toContain('Papi Chulo')

    await updateLead(A.tenantId, lead?.id ?? '', { name: 'Laura Gómez' })
    await receive(
      evolution(
        A,
        { remoteJid: `${PHONE.slice(1)}@s.whatsapp.net` },
        'quiero visitar',
        'Papi Chulo 69',
      ),
    )
    await flushReplies()
    expect(ai.runs[1]?.lead?.name).toBe('Laura Gómez')
    const [after] = await t.admin<{ name: string; name_source: string; profile_name: string }[]>`
      select name, name_source, profile_name from public.leads where id = ${lead?.id ?? ''}`
    expect(after).toEqual({
      name: 'Laura Gómez',
      name_source: 'client',
      profile_name: 'Papi Chulo 69',
    })
  })

  it('SEGURIDAD: un número dicho en el chat que ya es de OTRO cliente no une los leads (lo verifica una persona)', async () => {
    await receive(evolution(A, { remoteJid: `${LID}@lid` }, 'hola'))
    const [hidden] = await leadsOf(A.tenantId)
    await t.admin`insert into public.leads (tenant_id, phone, name, name_source, source)
      values (${A.tenantId}, ${PHONE}, 'Carolina Ruiz', 'client', 'web')`
    await updateLead(A.tenantId, hidden?.id ?? '', { contact_phone: '300 123 9876' })
    const rows = await leadsOf(A.tenantId)
    // Nadie se apropia de la memoria ni de las citas del otro: siguen siendo dos leads.
    expect(rows).toHaveLength(2)
    const [still] = await t.admin<{ phone: string | null; notes: string | null }[]>`
      select phone, notes from public.leads where id = ${hidden?.id ?? ''}`
    expect(still?.phone).toBeNull()
    expect(still?.notes).toContain('No se unieron automáticamente')
    expect(
      await t.admin`select 1 from public.lead_merges where primary_lead_id = ${hidden?.id ?? ''}`,
    ).toHaveLength(0)
  })

  it('el asistente guarda el número que dio un cliente con número oculto cuando no es de nadie', async () => {
    await receive(evolution(A, { remoteJid: `${LID}@lid` }, 'hola'))
    const [hidden] = await leadsOf(A.tenantId)
    await updateLead(A.tenantId, hidden?.id ?? '', { contact_phone: '300 123 9876' })
    const rows = await leadsOf(A.tenantId)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: hidden?.id, phone: PHONE, whatsapp_lid: LID })
  })
})
