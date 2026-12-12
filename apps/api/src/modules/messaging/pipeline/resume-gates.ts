import type { AssistantResume, ChannelType } from '@inmobiliaria/contracts'
import { and, desc, eq, inArray, isNull } from 'drizzle-orm'
import type { Tx } from '../../../db/client'
import { conversations, leads, messages } from '../../../db/schema'
import { leadWhatsappAddress } from '../../../integrations/whatsapp/identity'
import { type ResolvedChannel, resolveChannel } from '../../whatsapp/channels'
import { inboundRouteOf, testModeHolds } from '../../whatsapp/numbers/inbound'
import { messagingWindow } from '../channel-window'
import { withLead } from '../conversation-kind'
import { conversationWindow } from '../conversation-window'
import { botCtx, tenantInfo } from '../store'
import { isExcluded } from './inbound-media'
import type { PipelineDeps, ReplyJob } from './shared'

/*
 * COMPUERTAS del turno al devolverle el control al Empleado IA (todas deterministas). El
 * código solo decide SI corre un turno; qué responde (o si no responde) lo decide la IA.
 *  1. Lo último (sin borrar) es del cliente: ni del equipo ni del Empleado IA. Las notas internas
 *     (`role = 'system'`) no cuentan como respuesta.
 *  2. Ese mensaje tiene menos de `settings.inbox.assistant_resume_max_hours` (Configuración ›
 *     Bandeja); si no, `stale` (el panel avisa y se espera a que el cliente vuelva a escribir).
 *  3. Las mismas reglas que un mensaje entrante (`inbound.ts`), con sus mismas funciones: chat
 *     cerrado o en pausa, Empleado IA apagado, contacto bloqueado/excluido (`isExcluded`),
 *     vía conectada, ventana de 24 h de Meta (`conversationWindow` /
 *     `messagingWindow`) y modo prueba del número. El antiabuso (`abuseGate`, con los topes de
 *     costo) corre al ejecutar (`resume.ts`), porque deja nota y pausa si salta.
 */

/*
 * («se prende y no contesta»): antes una escalación abierta (o el chat marcado «escalado»)
 * frenaba este turno aunque una PERSONA acabara de encender el Empleado IA en ese chat (botón de
 * la Bandeja, reanudar en el lead o el copiloto): quedaba encendido y en silencio hasta que el
 * cliente volviera a escribir. Encenderlo es una decisión explícita del equipo; un mensaje
 * entrante tampoco mira las escalaciones. La escalación sigue abierta para el equipo.
 */
const HOUR = 3600_000

type ConvRow = typeof conversations.$inferSelect
type LeadRow = typeof leads.$inferSelect

/** Último mensaje que cuenta (cliente, equipo o Empleado IA; sin borrar ni notas internas). */
export async function lastCountedMessage(tx: Tx, conversationId: string) {
  const [row] = await tx
    .select({ id: messages.id, role: messages.role, createdAt: messages.createdAt })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        inArray(messages.role, ['user', 'assistant']),
        isNull(messages.deletedAt),
      ),
    )
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(1)
  return row ?? null
}

/** Último mensaje sin borrar del equipo o del Empleado IA (lo anterior ya está atendido). */
export async function lastAnswerAt(tx: Tx, conversationId: string): Promise<Date | null> {
  const [row] = await tx
    .select({ at: messages.createdAt })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        eq(messages.role, 'assistant'),
        isNull(messages.deletedAt),
      ),
    )
    .orderBy(desc(messages.createdAt))
    .limit(1)
  return row?.at ?? null
}

/** ¿Lo último de la conversación sigue siendo del cliente? (se vuelve a mirar al ejecutar). */
export async function customerHasLastWord(
  deps: Pick<PipelineDeps, 'data'>,
  tenantId: string,
  conversationId: string,
): Promise<boolean> {
  const last = await deps.data.withTenant(botCtx(tenantId), (tx) =>
    lastCountedMessage(tx, conversationId),
  )
  return last?.role === 'user'
}

export interface ResumePlan {
  resume: AssistantResume
  conv: ConvRow
  lead: LeadRow
  /** Mensaje del cliente que se atendería (el último). */
  lastCustomer: { id: string; createdAt: Date } | null
  /** Trabajo de respuesta listo para encolar (solo con `reply`). */
  job: ReplyJob | null
}

const none = (reason: NonNullable<AssistantResume['reason']>): AssistantResume => ({
  action: 'none',
  reason,
  hours: null,
})

/** Dirección del cliente en su canal y su identidad (la misma que usan las respuestas). */
export function contactOf(lead: LeadRow): { channelType: ChannelType; address: string | null } {
  const channelType = (lead.channel as ChannelType | null) ?? 'whatsapp'
  return channelType === 'whatsapp'
    ? { channelType, address: leadWhatsappAddress(lead) }
    : { channelType, address: lead.channelUserId }
}

/** ¿El Empleado IA puede escribirle ahora por esa vía? (ventana de Meta; QR no tiene). */
export function windowOpen(
  channel: ResolvedChannel,
  conv: ConvRow,
  channelType: ChannelType,
  now: Date,
) {
  if (channelType !== 'whatsapp') return messagingWindow(conv.lastInboundAt, now) === 'open'
  const provider = channel.row.provider
  if (provider !== 'meta' && provider !== 'twilio') return true
  const w = conversationWindow(
    {
      channel: 'whatsapp',
      provider,
      lastInboundAt: conv.lastInboundAt,
      lastInboundProvider: conv.lastInboundProvider,
      reopenSentAt: null,
    },
    now,
  )
  return w.action === 'reply'
}

/** Evalúa las compuertas (sin efectos). null = la conversación no existe en ese tenant. */
export async function planResumeTurn(
  deps: PipelineDeps,
  tenantId: string,
  conversationId: string,
  /** pausas que NO frenan el turno (el botón «Responder con IA» ignora la de la falla). */
  opts: { ignorePauseReasons?: readonly string[] } = {},
): Promise<ResumePlan | null> {
  const now = deps.integrations.clock.now()
  const base = await deps.data.withTenant(botCtx(tenantId), async (tx) => {
    const [row] = await tx.select().from(conversations).where(eq(conversations.id, conversationId))
    // un chat de grupo no tiene Empleado IA (sin lead): nunca hay turno.
    const conv = withLead(row)
    if (!conv || conv.tenantId !== tenantId) return null
    const [lead] = await tx.select().from(leads).where(eq(leads.id, conv.leadId))
    if (!lead) return null
    const info = await tenantInfo(tx, tenantId)
    return { conv, lead, info, last: await lastCountedMessage(tx, conv.id) }
  })
  if (!base) return null
  const { conv, lead, info, last } = base
  const lastCustomer = last?.role === 'user' ? { id: last.id, createdAt: last.createdAt } : null
  const plan = (resume: AssistantResume, job: ReplyJob | null = null): ResumePlan => ({
    resume,
    conv,
    lead,
    lastCustomer,
    job,
  })

  if (conv.status === 'closed' || conv.deletedAt) return plan(none('closed'))
  if (conv.botPaused && !opts.ignorePauseReasons?.includes(conv.botPausedReason ?? '')) {
    return plan(none('paused'))
  }
  if (!(info?.settings.bot_enabled ?? true)) return plan(none('bot_disabled'))
  if (!lastCustomer) return plan(none('answered'))
  const ageMs = now.getTime() - lastCustomer.createdAt.getTime()
  const maxHours = info?.settings.inbox.assistant_resume_max_hours ?? 24
  const hours = Math.max(0, Math.round(ageMs / HOUR))
  if (ageMs >= maxHours * HOUR) return plan({ action: 'stale', reason: null, hours })

  const { channelType, address } = contactOf(lead)
  if (!address) return plan(none('no_channel'))
  const identity =
    channelType === 'whatsapp'
      ? { phone: lead.phone, lid: lead.whatsappLid, bsuid: lead.whatsappBsuid }
      : undefined
  if (await isExcluded(deps, tenantId, address, channelType, identity)) return plan(none('blocked'))

  const channel = await resolveChannel(deps, tenantId, {
    channelId: channelType === 'whatsapp' ? conv.lastInboundChannelId : lead.contactChannelId,
    channelType,
  })
  if (!channel) return plan(none('no_channel'))
  if (!windowOpen(channel, conv, channelType, now)) return plan(none('window_closed'))
  if (channelType === 'whatsapp') {
    const route = await inboundRouteOf(deps, tenantId, channel.row.id)
    if (testModeHolds(route, address)) return plan(none('test_mode'))
  }
  return plan(
    { action: 'reply', reason: null, hours },
    {
      tenantId,
      channelId: channel.row.id,
      conversationId: conv.id,
      leadId: lead.id,
      phone: address,
      replyTo: address,
      ...(channelType !== 'whatsapp' ? { channelType } : {}),
      origin: 'resume',
    },
  )
}
