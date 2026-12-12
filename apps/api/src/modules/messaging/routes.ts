import {
  idParamSchema,
  type Message,
  type MessageDelivery,
  messageDeliverySchema,
  ok,
  sendMessageSchema,
} from '@inmobiliaria/contracts'
import { and, eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AppDeps, AppEnv } from '../../context'
import { conversations, messages } from '../../db/schema'
import { audit } from '../../lib/audit'
import { emitDomainEvent } from '../../lib/domain-events'
import { errors } from '../../lib/errors'
import { scopeOf } from '../../lib/scope'
import { validate } from '../../middleware/validate'
import { assertCanReply, loadForReply } from '../inbox/reply'
import { insertGroupReply } from '../inbox-groups/reply'
import { decorateOne } from '../inbox-messages/decorate'
import { assertQuotable } from '../inbox-messages/forward'
import { insertMessage, setBotPaused } from './store'

/*
 * Respuesta manual desde el dashboard (contrato conversations.ts):
 *   POST /v1/conversations/:id/messages  SendMessageInput → 201 Message  (conversations:write)
 *     valida antes la ventana (`inbox/reply.ts`): fuera de 24 h responde 409 WINDOW_CLOSED
 *     (Meta: plantilla de reapertura) o, por QR, acepta UN mensaje de reapertura (anti-spam:
 *     409 PROACTIVE_LIMIT). Guarda el mensaje (rol assistant, `sender_user_id` = usuario,
 *     entrega `pending`), pausa el bot si se pide y emite `message.outbound_requested`: el
 *     worker lo envía por la vía activa del número del cliente y marca `channel_id`.
 *   GET  /v1/conversations/:id/messages/:messageId/delivery → MessageDelivery (contracts)
 */
export function messagingRoutes(deps: AppDeps) {
  const r = new Hono<AppEnv>()

  r.post(
    '/:id/messages',
    validate('param', idParamSchema),
    validate('json', sendMessageSchema),
    async (c) => {
      const scope = scopeOf(c)
      const { id } = c.req.valid('param')
      const input = c.req.valid('json')
      const msg = await scope.db.run(async (tx) => {
        // chat de GRUPO → sale como la línea al grupo (sin ventana, sin pausa, sin lead).
        const groupRow = await insertGroupReply(tx, scope, id, input)
        if (groupRow) return groupRow
        const { conv, lead } = await loadForReply(tx, id)
        const gate = await assertCanReply(tx, conv, lead, deps.integrations.clock.now())
        // cita (de esta misma conversación; lo ajeno es 404).
        await assertQuotable(tx, conv.id, input.replyToId)
        if (conv.status === 'closed') {
          await tx.update(conversations).set({ status: 'active' }).where(eq(conversations.id, id))
        }
        const row = await insertMessage(tx, {
          tenantId: conv.tenantId,
          conversationId: conv.id,
          leadId: conv.leadId,
          role: 'assistant',
          content: input.content,
          senderUserId: scope.auth.userId,
          deliveryStatus: 'pending',
          channelId: gate.channelId,
          extra: { kind: 'text', replyToId: input.replyToId ?? null },
        })
        if (input.pauseBot && !conv.botPaused) {
          await setBotPaused(tx, conv, true, 'agent_reply')
          await emitDomainEvent(tx, conv.tenantId, 'lead.bot_paused', {
            leadId: conv.leadId,
            conversationId: conv.id,
            reason: 'agent_reply',
          })
        }
        await emitDomainEvent(tx, conv.tenantId, 'message.outbound_requested', {
          conversationId: conv.id,
          messageId: row.id,
          ...(gate.reopen ? { reopen: 'text' as const } : {}),
        })
        await audit(tx, scope, {
          action: 'message.sent',
          entity: 'message',
          entityId: row.id,
          diff: { conversationId: id, ...(gate.reopen ? { reopen: true } : {}) },
        })
        return row
      })
      const out: Message = await scopeOf(c).db.read((tx) => decorateOne(tx, scopeOf(c), msg))
      return c.json(ok(out), 201)
    },
  )

  r.get(
    '/:id/messages/:messageId/delivery',
    validate('param', z.object({ id: z.uuid(), messageId: z.uuid() })),
    async (c) => {
      const { id, messageId } = c.req.valid('param')
      const [row] = await c.var.db.read((tx) =>
        tx
          .select({
            deliveryStatus: messages.deliveryStatus,
            whatsappMessageId: messages.whatsappMessageId,
          })
          .from(messages)
          .where(and(eq(messages.id, messageId), eq(messages.conversationId, id))),
      )
      if (!row) throw errors.notFound('Mensaje')
      // Forma exacta del contrato (un estado desconocido en la base no se filtra tal cual).
      const out: MessageDelivery = messageDeliverySchema.parse({
        deliveryStatus: row.deliveryStatus,
        whatsappMessageId: row.whatsappMessageId,
      })
      return c.json(ok(out))
    },
  )

  return r
}
