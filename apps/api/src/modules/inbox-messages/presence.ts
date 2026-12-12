import { and, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import { conversationContext, conversations, messages } from '../../db/schema'
import { errorMessage } from '../../integrations/http'
import { mergeIdentity, parseSenderKey } from '../../integrations/whatsapp/identity'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { publishEvent } from '../../realtime/hub'
import { findWhatsappLead } from '../leads/whatsapp-identity'
import { botCtx } from '../messaging/store'
import { inboxSettingsOf } from './policy'
import { chatAddresses, convAndLead, conversationVia } from './via'

/*
 * «Escribiendo…» ():
 *  - Del CLIENTE hacia la Bandeja: Evolution `PRESENCE_UPDATE` (Baileys `presence.update`) →
 *    SSE `conversation.typing` (chat y lista). Baileys solo entrega la presencia de los contactos
 *    a los que la cuenta se suscribió: al abrir un chat en el CRM se llama `/chat/sendPresence`
 *    con `paused` y `delay: 0` (`presenceSubscribe` sin mostrar nada al cliente); también
 *    con cada mensaje entrante por QR y a las dos formas del chat (LID y número). Meta (Cloud
 *    API) no envía la presencia del cliente: no aplica.
 *  - Del ASESOR hacia el cliente (como WhatsApp): mientras escribe en el CRM, el cliente ve
 *    «escribiendo…» (`sendPresence`: Evolution `composing` 5 s; Meta, el indicador ligado al
 *    último mensaje recibido). Se puede apagar en Configuración › Bandeja (`share_typing`).
 * Todo es cosmético: nunca hace fallar nada y se limita en memoria para no saturar la vía.
 */

type Deps = Pick<AppDeps, 'data' | 'integrations' | 'env' | 'cipher' | 'logger'>

const WATCH_EVERY_MS = 60_000
const TYPING_EVERY_MS = 4_000
const lastCall = new Map<string, number>()

function throttled(key: string, every: number, now: number): boolean {
  const prev = lastCall.get(key)
  if (prev !== undefined && now - prev < every) return true
  if (lastCall.size > 5_000) lastCall.clear()
  lastCall.set(key, now)
  return false
}

/**
 * Suscribirse a la presencia del cliente (Evolution), en segundo plano: al abrir el chat y
 * con cada mensaje que entra por QR. Con LID y número se suscribe a LAS DOS formas: con chats por
 * LID, WhatsApp manda el «escribiendo…» desde el `@lid`. Un contacto de solo LID también (antes
 * `chatAddress` daba null sin teléfono y nunca se suscribía).
 */
export function watchPresenceInBackground(deps: Deps, tenantId: string, conversationId: string) {
  if (throttled(`watch:${conversationId}`, WATCH_EVERY_MS, Date.now())) return
  void (async () => {
    const ctx = await deps.data.withTenant(botCtx(tenantId), (tx) =>
      convAndLead(tx, conversationId),
    )
    if (ctx.lead.channel !== 'whatsapp') return
    const via = await conversationVia(deps, tenantId, ctx.conv, ctx.lead)
    const watch = via.channel?.provider.watchPresence?.bind(via.channel.provider)
    if (!watch) return
    for (const to of chatAddresses(ctx.lead)) await watch(to)
  })().catch((err) =>
    deps.logger.debug({ err: errorMessage(err), tenantId }, 'sin suscripción a la presencia'),
  )
}

/** `POST /v1/conversations/:id/typing`: el cliente ve «escribiendo…» (si la vía y el ajuste lo permiten). */
export async function sendTyping(
  deps: Deps,
  scope: Scope,
  conversationId: string,
): Promise<{ sent: boolean }> {
  const ctx = await scope.db.read(async (tx) => {
    const { conv, lead } = await convAndLead(tx, conversationId)
    const settings = await inboxSettingsOf(tx, scope.auth.tenant.id)
    const [last] = await tx
      .select({ id: messages.whatsappMessageId })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.role, 'user'),
          isNotNull(messages.whatsappMessageId),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(1)
    return { conv, lead, settings, lastInbound: last?.id ?? null }
  })
  if (ctx.conv.status === 'closed') throw errors.invalidState('La conversación está cerrada')
  if (!ctx.settings.share_typing || ctx.lead.channel !== 'whatsapp') return { sent: false }
  if (throttled(`typing:${conversationId}`, TYPING_EVERY_MS, Date.now())) return { sent: false }
  const via = await conversationVia(deps, scope.auth.tenant.id, ctx.conv, ctx.lead)
  if (!via.channel || !via.to) return { sent: false }
  try {
    await via.channel.provider.sendPresence(
      via.to,
      ctx.lastInbound ? { messageId: ctx.lastInbound } : undefined,
    )
    return { sent: true }
  } catch (err) {
    deps.logger.debug({ err: errorMessage(err) }, 'no se pudo enviar «escribiendo…»')
    return { sent: false }
  }
}

/** Webhook: presencia del cliente → `conversation.typing` (tenant de la vía que lo recibió). */
export async function applyPresence(
  deps: Pick<AppDeps, 'data' | 'logger'>,
  tenantId: string,
  items: readonly { jid: string; alt?: string; state: 'composing' | 'recording' | 'paused' }[],
): Promise<number> {
  let sent = 0
  for (const p of items) {
    try {
      const ok = await deps.data.withTenant(botCtx(tenantId), async (tx) => {
        // el chat (`@lid` o número) y su otra forma, si vino: cualquiera encuentra al cliente.
        const identity = mergeIdentity(parseSenderKey(p.jid), parseSenderKey(p.alt))
        const found = await findWhatsappLead(tx, tenantId, identity)
        if (!found) return false
        const [conv] = await tx
          .select({ id: conversations.id })
          .from(conversations)
          .where(and(eq(conversations.leadId, found.lead.id), isNull(conversations.deletedAt)))
          .orderBy(desc(conversations.lastMessageAt))
          .limit(1)
        if (!conv) return false
        await publishEvent(tx, tenantId, 'conversation.typing', {
          conversationId: conv.id,
          actor: 'customer',
          state: p.state,
        })
        // la ventana antes de responder espera (hasta su máximo) si sigue escribiendo.
        const typingAt = p.state === 'paused' ? null : sql`now()`
        await tx
          .insert(conversationContext)
          .values({ conversationId: conv.id, tenantId, customerTypingAt: typingAt })
          .onConflictDoUpdate({
            target: conversationContext.conversationId,
            set: { customerTypingAt: typingAt },
          })
        return true
      })
      if (ok) sent++
    } catch (err) {
      deps.logger.warn({ err: errorMessage(err), tenantId }, 'presencia no aplicada')
    }
  }
  return sent
}
