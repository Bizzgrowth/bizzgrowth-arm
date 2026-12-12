import {
  type ChannelType,
  GROUP_FEATURES,
  type MessagingFeature,
  type MessagingProvider,
  providerAllows,
} from '@inmobiliaria/contracts'
import { eq } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import type { Tx } from '../../db/client'
import {
  type conversations,
  conversations as conversationsTable,
  type leads,
  leads as leadsTable,
  type messages,
} from '../../db/schema'
import { ProviderError } from '../../integrations/whatsapp'
import { leadWhatsappAddress, lidJid } from '../../integrations/whatsapp/identity'
import { AppError, errors } from '../../lib/errors'
import { withLead } from '../messaging/conversation-kind'
import { type ResolvedChannel, resolveChannel } from '../whatsapp/channels'

/*
 * Vía por la que se actúa sobre una conversación: WhatsApp → la vía ACTIVA del número por
 * el que escribió el cliente; Instagram/Messenger → el canal de contacto del lead.
 * La capacidad se mide con esa vía (`MESSAGING_CAPABILITIES`): lo que no permite → 422
 * UNSUPPORTED_BY_PROVIDER con la explicación, ANTES de tocar nada.
 */

type ConversationRow = typeof conversations.$inferSelect
type LeadRow = typeof leads.$inferSelect
type MessageRow = typeof messages.$inferSelect
type Deps = Pick<AppDeps, 'data' | 'integrations' | 'env' | 'cipher' | 'logger'>

export interface ConversationVia {
  channel: ResolvedChannel | null
  provider: MessagingProvider | null
  /** Dirección del chat en el proveedor (teléfono, JID `@lid`, IGSID o PSID). */
  to: string | null
}

/**
 * Dirección del chat: Instagram/Messenger su IGSID/PSID; WhatsApp el teléfono y, si no lo hay
 * (contactos de solo LID), el JID `<lid>@lid` o el BSUID, como `leadWhatsappAddress`.
 */
export function chatAddress(lead: LeadRow): string | null {
  if (lead.channel === 'instagram' || lead.channel === 'messenger') return lead.channelUserId
  if (lead.phone?.startsWith('+lid')) return `${lead.phone.slice(4)}@lid`
  return leadWhatsappAddress(lead)
}

/** todas las formas del chat de WhatsApp (teléfono y `<lid>@lid`), sin repetir. */
export function chatAddresses(lead: LeadRow): string[] {
  const out = [chatAddress(lead), lead.whatsappLid ? lidJid(lead.whatsappLid) : null]
  return [...new Set(out.filter((a): a is string => Boolean(a)))]
}

export async function conversationVia(
  deps: Deps,
  tenantId: string,
  conv: ConversationRow,
  lead: LeadRow,
): Promise<ConversationVia> {
  const channel =
    lead.channel === 'whatsapp'
      ? await resolveChannel(deps, tenantId, {
          channelId: conv.lastInboundChannelId,
          channelType: 'whatsapp',
        })
      : await resolveChannel(deps, tenantId, {
          channelId: lead.contactChannelId,
          channelType: lead.channel as ChannelType,
        })
  return {
    channel,
    provider: (channel?.row.provider as MessagingProvider | undefined) ?? null,
    to: chatAddress(lead),
  }
}

/** Conversación y lead SIN bloquear filas (consultas previas en transacciones de lectura). */
export async function convAndLead(tx: Tx, conversationId: string) {
  const [row] = await tx
    .select({ conv: conversationsTable, lead: leadsTable })
    .from(conversationsTable)
    .innerJoin(leadsTable, eq(leadsTable.id, conversationsTable.leadId))
    .where(eq(conversationsTable.id, conversationId))
    .limit(1)
  // La unión con `leads` deja fuera los chats de grupo: sin lead, 404.
  const conv = withLead(row?.conv)
  if (!row || !conv) throw errors.notFound('Conversación')
  return { conv, lead: row.lead }
}

export function unsupported(reason: string) {
  return new AppError(422, 'UNSUPPORTED_BY_PROVIDER', reason)
}

/**
 * lo que pasa por el proveedor necesita el lead; en un chat de GRUPO (sin lead) la Bandeja
 * solo envía texto y citas (`GROUP_FEATURES`): lo demás, 422 con la explicación.
 */
export function groupLead(lead: LeadRow | null, feature: MessagingFeature): LeadRow {
  if (lead) return lead
  const reason = GROUP_FEATURES[feature]
  throw unsupported(reason === true ? 'No disponible en los grupos.' : reason)
}

/** Exige que la vía permita la función (si no, 422 con la explicación). */
export function assertFeature(via: ConversationVia, feature: MessagingFeature): void {
  const ok = providerAllows(via.provider, feature)
  if (ok !== true) throw unsupported(ok)
}

/**
 * Para editar/borrar/reaccionar un mensaje YA enviado hay que usar la vía por la que salió (o
 * entró): su id solo existe en ese proveedor.
 */
export function assertSameVia(via: ConversationVia, msg: MessageRow): void {
  if (!msg.whatsappMessageId) {
    throw new AppError(409, 'NOT_DELIVERED', 'El mensaje aún no tiene confirmación del canal')
  }
  if (msg.channelId && via.channel && msg.channelId !== via.channel.row.id) {
    throw unsupported(
      'Este mensaje pasó por otra vía del número; la vía activa no puede modificarlo.',
    )
  }
}

/** Error del proveedor → error claro para la persona (sin detalles técnicos). */
export function providerFailure(err: unknown): AppError {
  if (err instanceof ProviderError && err.code === 'unsupported') return unsupported(err.message)
  if (err instanceof ProviderError && err.code === 'outside_window') {
    return new AppError(
      409,
      'WINDOW_CLOSED',
      'El canal ya no permite esta acción (ventana cerrada)',
    )
  }
  return new AppError(502, 'PROVIDER_ERROR', 'El canal no aceptó la acción. Intenta de nuevo.')
}
