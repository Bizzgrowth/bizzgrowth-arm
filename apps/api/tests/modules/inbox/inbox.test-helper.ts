import type { TestApp } from '../../../src/integrations/testing'

/*
 * Ayudantes de las pruebas de la bandeja: leads, conversaciones y mensajes sembrados con el
 * superusuario de pruebas (el trigger `messages → conversations` mantiene el resumen).
 */

let seq = 0
export const phone = () =>
  `+57312${String(1_000_000 + Math.floor(Math.random() * 8_000_000) + seq++)}`

export interface SeedConv {
  leadId: string
  convId: string
  phone: string
}

export async function seedConversation(
  t: TestApp,
  tenantId: string,
  o: {
    name?: string
    channelId?: string | null
    /** Horas desde el último mensaje del cliente (null = el cliente nunca escribió). */
    inboundHoursAgo?: number | null
    text?: string
    assignedTo?: string | null
    status?: 'active' | 'escalated' | 'closed'
    botPaused?: boolean
    channel?: 'whatsapp' | 'instagram'
  } = {},
): Promise<SeedConv> {
  const p = phone()
  const channel = o.channel ?? 'whatsapp'
  const [lead] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name, assigned_to, channel, channel_user_id)
    values (${tenantId}, ${channel === 'whatsapp' ? p : null}, ${o.name ?? 'Cliente Bandeja'},
      ${o.assignedTo ?? null}, ${channel}, ${channel === 'whatsapp' ? null : `ig-${p.slice(1)}`})
    returning id`
  const [conv] = await t.admin<{ id: string }[]>`
    insert into public.conversations (tenant_id, lead_id, status, bot_paused, bot_paused_reason)
    values (${tenantId}, ${lead?.id ?? ''}, ${o.status ?? 'active'}, ${o.botPaused ?? false},
      ${o.botPaused ? 'manual' : null})
    returning id`
  const ids = { leadId: lead?.id ?? '', convId: conv?.id ?? '', phone: p }
  const hours = o.inboundHoursAgo === undefined ? 1 : o.inboundHoursAgo
  if (hours === null) {
    await addMessage(t, tenantId, ids.convId, 'assistant', 'Hola, te escribimos', {
      minutesAgo: 30,
    })
  } else {
    await addMessage(t, tenantId, ids.convId, 'user', o.text ?? 'Hola, me interesa', {
      minutesAgo: hours * 60,
      channelId: o.channelId ?? null,
    })
  }
  return ids
}

export async function addMessage(
  t: TestApp,
  tenantId: string,
  convId: string,
  role: 'user' | 'assistant' | 'system',
  content: string,
  o: { minutesAgo?: number; channelId?: string | null } = {},
) {
  const at = new Date(Date.now() - (o.minutesAgo ?? 0) * 60_000).toISOString()
  await t.admin`insert into public.messages (tenant_id, conversation_id, role, content, channel_id, created_at)
    values (${tenantId}, ${convId}, ${role}, ${content}, ${o.channelId ?? null}, ${at}::timestamptz)`
}

/** Vía activa del número predeterminado (la que deja conectada `connectDefaultChannel`). */
export async function defaultNumberId(t: TestApp, tenantId: string): Promise<string> {
  const [n] = await t.admin<{ id: string }[]>`
    select id from public.whatsapp_numbers where tenant_id = ${tenantId} and is_default`
  return n?.id ?? ''
}
