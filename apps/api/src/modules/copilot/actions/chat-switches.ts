import { eq } from 'drizzle-orm'
import { conversations } from '../../../db/schema'
import { releaseConversation, takeConversation } from '../../inbox/service'
import { pauseConversationBot, resumeConversationBot } from '../../leads/service/conversations'
import { bold } from '../format'
import { leadForMessage } from './new-chat'
import { type ActionCtx, type ActionDef, refuse } from './types'

/*
 * INTERRUPTORES DE UN CHAT desde el copiloto, con los MISMOS servicios de la Bandeja:
 * apagar el Empleado IA (`pauseConversationBot`), ENCENDERLO sin responder nada (`resume_bot`,  * «reanuda la IA con Laura»; antes solo existía «contéstale y enciéndela»), tomar y soltar el chat
 * (estos dos a nombre del usuario del equipo vinculado: `needsUser`). el cliente se busca
 * también por nombre o celular (antes solo por la referencia L1… de los chats recientes) y, si el
 * chat ya está como se pide, se dice en vez de proponer un cambio vacío.
 */

type Kind = 'pause_bot' | 'resume_bot' | 'take_chat' | 'release_chat'

async function chatState(ctx: ActionCtx, id: string) {
  const [row] = await ctx.scope.db.read((tx) =>
    tx
      .select({ paused: conversations.botPaused, takenBy: conversations.takenBy })
      .from(conversations)
      .where(eq(conversations.id, id)),
  )
  return row ?? null
}

function chatOp(o: {
  kind: Kind
  head: string
  needsUser: boolean
  description: string
  /** Ya está así: el motivo (sin proponer nada). */
  already?: (s: { paused: boolean; takenBy: string | null }) => string | null
  run: (ctx: ActionCtx, conversationId: string) => Promise<unknown>
  done: string
}): ActionDef {
  return {
    kind: o.kind,
    needsUser: o.needsUser,
    description: `${o.description} Cliente: L1… o lead_name/lead_phone.`,
    params: '{"lead": "L1", "lead_name": null}',
    async prepare(ctx, params) {
      const found = await leadForMessage(ctx, params)
      if (!found.ok) return found.prepared
      const lead = found.lead
      const name = bold(lead.name ?? 'el cliente')
      if (!lead.conversationId) {
        return refuse(
          `${name} todavía no tiene chat con la línea (nunca nos ha escrito).`,
          'not_found',
        )
      }
      const state = await chatState(ctx, lead.conversationId)
      if (!state) return refuse('¿Cuál chat? No lo encontré.', 'not_found')
      const why = o.already?.(state)
      if (why) return refuse(`${why.replace('{name}', name)}: no hay nada que cambiar.`, 'conflict')
      return {
        ok: true,
        op: {
          kind: o.kind,
          payload: { conversationId: lead.conversationId, leadName: lead.name },
          summary: [`${o.head} ${name}`],
        },
      }
    },
    async execute(ctx, p) {
      await o.run(ctx, String(p.conversationId))
      return `✅ ${o.done} ${p.leadName ?? 'el cliente'}`
    },
  }
}

export const pauseBot = chatOp({
  kind: 'pause_bot',
  head: '⏸️ Apagar el Empleado IA en el chat de',
  needsUser: false,
  description:
    'Apagar (pausar) el Empleado IA en el chat de un cliente para atenderlo una persona.',
  already: (s) => (s.paused ? 'El Empleado IA ya está apagado en el chat de {name}' : null),
  run: (ctx, id) => pauseConversationBot(ctx.scope, id, { reason: 'manual' }),
  done: 'Empleado IA en pausa en el chat de',
})

export const resumeBot = chatOp({
  kind: 'resume_bot',
  head: '▶️ Encender (reanudar) el Empleado IA en el chat de',
  needsUser: false,
  description:
    'Encender (reanudar) el Empleado IA en el chat de un cliente SIN enviarle nada (si además piden responderle, usa resume_and_reply).',
  already: (s) =>
    s.paused || s.takenBy ? null : 'El Empleado IA ya está encendido en el chat de {name}',
  run: (ctx, id) => resumeConversationBot(ctx.scope, id),
  done: 'Empleado IA encendido en el chat de',
})

export const takeChat = chatOp({
  kind: 'take_chat',
  head: '🙋 Tomar (a tu nombre) el chat de',
  needsUser: true,
  description:
    'Tomar el chat de un cliente a nombre de quien escribe (la IA se pausa en ese chat).',
  run: (ctx, id) => takeConversation(ctx.scope, id, { force: false }, ctx.now),
  done: 'Tomaste el chat de',
})

export const releaseChat = chatOp({
  kind: 'release_chat',
  head: '↩️ Soltar y devolverle al Empleado IA el chat de',
  needsUser: true,
  description: 'Soltar un chat tomado y devolvérselo al Empleado IA (responde lo pendiente).',
  run: (ctx, id) => releaseConversation(ctx.scope, id, ctx.now),
  done: 'El Empleado IA retomó el chat de',
})
