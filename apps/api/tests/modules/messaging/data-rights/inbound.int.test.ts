import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildTestApp, fakeAi, type TestApp } from '../../../../src/integrations/testing'
import { contactHash, contactHashKeys } from '../../../../src/modules/data-rights/contact-hash'
import { handleDataRightsRequest } from '../../../../src/modules/messaging/data-rights/inbound'
import type { InboundJob } from '../../../../src/modules/messaging/pipeline/shared'
import type { ConversationRow, LeadRow } from '../../../../src/modules/messaging/store'
import { cleanupTestData, registerTenant } from '../../../support/int-app'

/*
 * SEC-46: la revocatoria por chat solo excluye la identidad que ESCRIBIÓ el mensaje. Un
 * cliente de Instagram/Messenger puede dar cualquier teléfono "de contacto" (el asistente lo
 * guarda sin verificar); si después escribe "no autorizo", ese número de WhatsApp —que puede ser
 * de OTRA persona— no debe quedar silenciado ni marcado como revocado.
 */

const IGSID = '7766554433221100'
const VICTIM = '+573007770011'

let t: TestApp
let tenantId: string

beforeAll(async () => {
  t = await buildTestApp({ ai: fakeAi(() => ({ reply_text: 'ok' })) })
  tenantId = (await registerTenant(t.app)).tenantId
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

async function igTurn(text: string) {
  const [lead] = await t.admin<LeadRow[]>`
    insert into public.leads (tenant_id, channel, channel_user_id, phone, name, source)
    values (${tenantId}, 'instagram', ${IGSID}, ${VICTIM}, 'Cliente IG', 'instagram')
    returning id`
  const [conv] = await t.admin<ConversationRow[]>`
    insert into public.conversations (tenant_id, lead_id) values (${tenantId}, ${lead?.id ?? ''})
    returning id`
  const [msg] = await t.admin<{ id: string }[]>`
    insert into public.messages (tenant_id, conversation_id, role, content)
    values (${tenantId}, ${conv?.id ?? ''}, 'user', ${text}) returning id`
  const [leadRow] = await t.admin<LeadRow[]>`
    select id, tenant_id as "tenantId", channel, channel_user_id as "channelUserId", phone, name
    from public.leads where id = ${lead?.id ?? ''}`
  const job: InboundJob = {
    tenantId,
    channelId: '00000000-0000-4000-8000-000000000000',
    provider: 'instagram',
    channelType: 'instagram',
    from: IGSID,
    replyTo: IGSID,
    messageId: `mid-sec46-${Date.now()}`,
    type: 'text',
    text,
    mediaRef: null,
    fromMe: false,
    isGroup: false,
    buttonPayload: null,
    senderName: 'Cliente IG',
    timestamp: new Date().toISOString(),
  }
  return {
    job,
    channelType: 'instagram' as const,
    lead: leadRow as LeadRow,
    conv: conv as ConversationRow,
    messageId: msg?.id ?? '',
    content: text,
    tenantName: 'Inmobiliaria',
    botEnabled: false,
  }
}

describe('revocatoria por chat: solo la identidad que escribió (SEC-46)', () => {
  it('"no autorizo" por Instagram no excluye el teléfono no verificado que dio el cliente', async () => {
    const handled = await handleDataRightsRequest(t.deps, null, await igTurn('No autorizo'))
    expect(handled).toBe(true)
    const keys = contactHashKeys(t.deps.env)
    const igHash = contactHash(keys[0] as Buffer, tenantId, { channel: 'instagram', id: IGSID })
    const victimHash = contactHash(keys[0] as Buffer, tenantId, {
      channel: 'whatsapp',
      id: VICTIM,
    })
    const rows = await t.admin<{ phone: string | null; contact_hash: string; source: string }[]>`
      select phone, contact_hash, source from public.excluded_contacts
      where tenant_id = ${tenantId}`
    // La cuenta de Instagram que escribió sí queda excluida.
    expect(rows).toContainEqual({ phone: null, contact_hash: igHash, source: 'revocation' })
    // El número de WhatsApp (de quien sea) no: ni por teléfono ni por huella.
    expect(rows.some((r) => r.phone === VICTIM || r.contact_hash === victimHash)).toBe(false)
    // El equipo recibe el aviso para decidir desde el panel.
    const [esc] = await t.admin<{ reason_detail: string }[]>`
      select reason_detail from public.escalations where tenant_id = ${tenantId}`
    expect(esc?.reason_detail).toContain('no se excluyó automáticamente')
  })
})
