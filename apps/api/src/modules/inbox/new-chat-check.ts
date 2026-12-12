import {
  type NewChatCheck,
  type NewChatCheckInput,
  type NewChatLine,
  WHATSAPP_PROVIDERS,
  type WhatsappProvider,
} from '@inmobiliaria/contracts'
import { and, asc, desc, eq, isNotNull, isNull, ne } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import type { Tx } from '../../db/client'
import { conversations, excludedContacts, whatsappChannels, whatsappNumbers } from '../../db/schema'
import { errorMessage } from '../../integrations/http'
import type { Scope } from '../../lib/scope'
import { contactHashKeys } from '../data-rights/contact-hash'
import { exclusionMatch } from '../data-rights/exclusion'
import { findLeadByIdentity } from '../messaging/store'
import { type ResolvedChannel, resolveChannel } from '../whatsapp/channels'
import { findBlock } from './blocks'
import { reopenParams, reopenText } from './reply'

/*
 * Comprobar un número ANTES de abrir un chat nuevo (CANALES-Y-BANDEJA.md §14.2). No
 * guarda NADA. Orden: línea que envía → bloqueado → excluido → chat existente (por teléfono e
 * identidad, también fusionados: `findLeadByIdentity`) → ¿tiene WhatsApp?
 *  - QR (Evolution): `/chat/whatsappNumbers` lo confirma o lo descarta.
 *  - API de Meta / Twilio: no hay forma oficial de comprobarlo antes (`unverifiable`): el chat
 *    empieza con la plantilla y, si Meta responde 131026, no se crea nada (`new-chat.ts`).
 * Instagram y Messenger no permiten escribir primero a quien no escribió: no hay chat nuevo.
 */

type Deps = Pick<AppDeps, 'env' | 'cipher' | 'integrations' | 'data' | 'logger'>

const isProvider = (p: string): p is WhatsappProvider =>
  (WHATSAPP_PROVIDERS as readonly string[]).includes(p)

/** Líneas de WhatsApp vigentes cuya vía ACTIVA está conectada (las que pueden enviar). */
export async function sendingLines(tx: Tx): Promise<(NewChatLine & { channelId: string })[]> {
  const rows = await tx
    .select({
      numberId: whatsappNumbers.id,
      name: whatsappNumbers.name,
      phoneE164: whatsappNumbers.phoneE164,
      isDefault: whatsappNumbers.isDefault,
      channelId: whatsappChannels.id,
      provider: whatsappChannels.provider,
    })
    .from(whatsappNumbers)
    .innerJoin(whatsappChannels, eq(whatsappChannels.id, whatsappNumbers.activeChannelId))
    .where(and(isNull(whatsappNumbers.archivedAt), eq(whatsappChannels.status, 'connected')))
    .orderBy(desc(whatsappNumbers.isDefault), asc(whatsappNumbers.createdAt))
  return rows.flatMap((r) => (isProvider(r.provider) ? [{ ...r, provider: r.provider }] : []))
}

/** Chat existente del lead: la conversación vigente (no eliminada ni cerrada) más reciente. */
export async function openConversationOf(tx: Tx, leadId: string) {
  const [c] = await tx
    .select({ id: conversations.id })
    .from(conversations)
    .where(
      and(
        eq(conversations.leadId, leadId),
        isNull(conversations.deletedAt),
        ne(conversations.status, 'closed'),
        isNotNull(conversations.lastMessageAt),
      ),
    )
    .orderBy(desc(conversations.createdAt))
    .limit(1)
  return c?.id ?? null
}

export interface CheckOutcome extends NewChatCheck {
  channelId: string | null
  channel: ResolvedChannel | null
}

export async function checkNewChat(
  deps: Deps,
  scope: Scope,
  input: NewChatCheckInput,
): Promise<CheckOutcome> {
  const tenantId = scope.auth.tenant.id
  const phone = input.phone
  const pre = await scope.db.read(async (tx) => {
    const lines = await sendingLines(tx)
    const line = input.numberId
      ? (lines.find((l) => l.numberId === input.numberId) ?? null)
      : (lines[0] ?? null)
    const blocked = await findBlock(tx, tenantId, 'whatsapp', phone)
    const [excluded] = await tx
      .select({ id: excludedContacts.id })
      .from(excludedContacts)
      .where(
        exclusionMatch(tenantId, { channel: 'whatsapp', id: phone }, contactHashKeys(deps.env)),
      )
      .limit(1)
    const found = await findLeadByIdentity(tx, tenantId, { channel: 'whatsapp', phone })
    const conversationId = found ? await openConversationOf(tx, found.lead.id) : null
    return { lines, line, blocked, excluded, found, conversationId }
  })
  const requiresTemplate = pre.line ? pre.line.provider !== 'evolution' : false
  const base: CheckOutcome = {
    phone,
    status: 'ready',
    verified: false,
    line: pre.line ? strip(pre.line) : null,
    lines: pre.lines.map(strip),
    requiresTemplate,
    templatePreview: requiresTemplate
      ? reopenText(reopenParams(null, scope.auth.fullName, scope.auth.tenant.name))
      : null,
    existing: pre.found ? { leadId: pre.found.lead.id, conversationId: pre.conversationId } : null,
    profileName: null,
    channelId: pre.line?.channelId ?? null,
    channel: null,
  }
  if (!pre.line) return { ...base, status: 'no_line' }
  if (pre.blocked) return { ...base, status: 'blocked' }
  if (pre.excluded) return { ...base, status: 'excluded' }
  if (pre.conversationId) return { ...base, status: 'existing' }
  const channel = await resolveChannel(deps, tenantId, {
    channelId: pre.line.channelId,
    channelType: 'whatsapp',
  })
  if (!channel || channel.row.id !== pre.line.channelId) return { ...base, status: 'no_line' }
  if (requiresTemplate || !channel.provider.checkNumbers) {
    return { ...base, status: 'unverifiable', channel }
  }
  try {
    const [hit] = await channel.provider.checkNumbers([phone])
    const exists = hit?.exists === true
    return {
      ...base,
      status: exists ? 'ready' : 'no_whatsapp',
      verified: exists,
      profileName: exists ? (hit?.name ?? null) : null,
      channel,
    }
  } catch (err) {
    deps.logger.warn({ err: errorMessage(err), tenantId }, 'no se pudo comprobar el número')
    return { ...base, status: 'check_failed', channel }
  }
}

function strip(l: NewChatLine & { channelId: string }): NewChatLine {
  return {
    numberId: l.numberId,
    name: l.name,
    phoneE164: l.phoneE164,
    provider: l.provider,
    isDefault: l.isDefault,
  }
}

/** Lo que ve el cliente HTTP (sin la vía interna ni el proveedor). */
export function publicCheck(o: CheckOutcome): NewChatCheck {
  const { channelId: _c, channel: _p, ...out } = o
  return out
}
