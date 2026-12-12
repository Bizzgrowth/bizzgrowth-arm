import { providerAllows } from '@inmobiliaria/contracts'
import { and, desc, eq, isNotNull } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import { conversations, leads, messages } from '../../db/schema'
import { errorMessage } from '../../integrations/http'
import { botCtx } from '../messaging/store'
import { conversationVia } from './via'

/*
 * «Marcar como leído» también en el canal: al abrir/leer un chat en la Bandeja, el cliente
 * ve el ✓✓ azul en su último mensaje (WhatsApp Evolution y Meta, Messenger). Lo que la vía no
 * permite (Twilio, Instagram) se omite en silencio. Es cosmético: corre en segundo plano y nunca
 * hace fallar la petición.
 */

type Deps = Pick<AppDeps, 'data' | 'integrations' | 'env' | 'cipher' | 'logger'>

export async function sendReadReceipt(
  deps: Deps,
  tenantId: string,
  conversationId: string,
): Promise<boolean> {
  const ctx = await deps.data.withTenant(botCtx(tenantId), async (tx) => {
    const [row] = await tx
      .select({ c: conversations, l: leads })
      .from(conversations)
      .innerJoin(leads, eq(leads.id, conversations.leadId))
      .where(eq(conversations.id, conversationId))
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
    return row && last?.id ? { ...row, providerId: last.id } : null
  })
  if (!ctx) return false
  const via = await conversationVia(deps, tenantId, ctx.c, ctx.l)
  if (providerAllows(via.provider, 'markRead') !== true) return false
  if (!via.channel?.provider.markRead || !via.to) return false
  await via.channel.provider.markRead(via.to, { id: ctx.providerId, fromMe: false })
  return true
}

/** En segundo plano (no bloquea la respuesta de `POST /read`). */
export function readReceiptInBackground(deps: Deps, tenantId: string, conversationId: string) {
  void sendReadReceipt(deps, tenantId, conversationId).catch((err) =>
    deps.logger.warn(
      { err: errorMessage(err), tenantId },
      'no se pudo marcar como leído en el canal',
    ),
  )
}
