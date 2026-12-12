import { eq } from 'drizzle-orm'
import { conversations, messages } from '../../../db/schema'
import { audit } from '../../../lib/audit'
import { emitDomainEvent } from '../../../lib/domain-events'
import { AppError } from '../../../lib/errors'
import { actorUserId } from '../../../lib/scope'
import { resolveLlmChain } from '../../ai-providers/chain'
import { recordAiUsage } from '../../ai-usage/record'
import { assertCanReply, humanWindow, loadForReply } from '../../inbox/reply'
import { resumeConversationBot } from '../../leads/service/conversations'
import { withinContactHours } from '../../messaging/contact-hours'
import { lastCountedMessage } from '../../messaging/pipeline/resume-gates'
import { insertMessage } from '../../messaging/store'
import type { LeadRef } from '../context'
import type { CopilotErrorCode } from '../errors'
import { bold } from '../format'
import { aiTextGuard } from '../links'
import { failLine } from './fail'
import { executeNewChat, leadForMessage, outOfHoursText, prepareNewChat } from './new-chat'
import { type ActionCtx, type ActionDef, type Prepared, refuse, str } from './types'

/*
 * CHATS desde el copiloto, con los MISMOS servicios de la Bandeja:
 *  - send_message: mensaje al cliente por el camino de una respuesta del panel (`assertCanReply`
 *    + `message.outbound_requested`), solo dentro de la ventana de 24 h; si lo último no es del
 *    cliente (no es una respuesta), además dentro de la franja de la Ley 2300;
 *  - resume_and_reply («contéstale»): envía la respuesta (dictada o preparada por la IA sobre el
 *    último mensaje del cliente) y ENCIENDE el Empleado IA (`resumeConversationBot`). El mensaje se
 *    guarda ANTES de encenderlo: el turno de «devolver el control» ve que ya se respondió y no
 *    contesta dos veces;
 *  - apagar/encender la IA, tomar y soltar el chat viven en chat-switches.ts.
 */

const who = (l: LeadRef) => `${bold(l.name ?? 'el cliente')}`
const nameOf = (p: Record<string, unknown>) => `${bold(p.leadName ?? 'el cliente')}`

/** ¿Se le puede escribir ahora? null = sí; si no, el motivo para la persona y su código. */
async function sendBlock(
  ctx: ActionCtx,
  conversationId: string,
  name: string,
): Promise<{ reply: string; code: CopilotErrorCode } | null> {
  // `run` (no `read`): `loadForReply` bloquea la fila; la transacción no escribe nada.
  return ctx.scope.db.run(async (tx) => {
    const { conv, lead } = await loadForReply(tx, conversationId).catch(() => ({
      conv: null,
      lead: null,
    }))
    if (!conv || !lead) return { reply: 'No encontré ese chat.', code: 'not_found' }
    const { window } = await humanWindow(tx, conv, lead, ctx.now)
    if (window.action !== 'reply') {
      return {
        reply: `No le puedo escribir a ${name}: su ventana de 24 h está cerrada (pasaron más de 24 h desde su último mensaje). Escríbele desde la Bandeja con la plantilla para retomar.`,
        code: 'window_closed',
      }
    }
    const last = await lastCountedMessage(tx, conv.id)
    if (last?.role !== 'user' && !withinContactHours(ctx.now, { timeZone: ctx.timezone })) {
      return {
        reply: `${name} no ha escrito de último y estamos fuera del horario permitido (Ley 2300). Escríbele en horario hábil.`,
        code: 'contact_hours',
      }
    }
    return null
  })
}

/** Guarda y pide el envío (igual que `POST /v1/conversations/:id/messages`). */
async function sendToClient(ctx: ActionCtx, conversationId: string, text: string, name: string) {
  // Auditoría M2: ventana de 24 h y franja de la Ley 2300 OTRA VEZ al confirmar (el SÍ puede
  // llegar minutos después de la propuesta, ya fuera de la franja).
  const blocked = await sendBlock(ctx, conversationId, name)
  if (blocked) {
    throw blocked.code === 'window_closed'
      ? new AppError(409, 'WINDOW_CLOSED', blocked.reply)
      : new AppError(409, 'CONFLICT', blocked.reply, { copilot: 'contact_hours' })
  }
  await ctx.scope.db.run(async (tx) => {
    const { conv, lead } = await loadForReply(tx, conversationId)
    const { window } = await humanWindow(tx, conv, lead, ctx.now)
    if (window.action !== 'reply') {
      throw new AppError(
        409,
        'WINDOW_CLOSED',
        'Ya pasaron 24 h desde el último mensaje del cliente',
      )
    }
    const gate = await assertCanReply(tx, conv, lead, ctx.now)
    if (conv.status === 'closed') {
      await tx.update(conversations).set({ status: 'active' }).where(eq(conversations.id, conv.id))
    }
    const row = await insertMessage(tx, {
      tenantId: conv.tenantId,
      conversationId: conv.id,
      leadId: conv.leadId,
      role: 'assistant',
      content: text,
      senderUserId: actorUserId(ctx.scope),
      deliveryStatus: 'pending',
      channelId: gate.channelId,
      extra: { kind: 'text' },
    })
    await emitDomainEvent(tx, conv.tenantId, 'message.outbound_requested', {
      conversationId: conv.id,
      messageId: row.id,
    })
    await audit(tx, ctx.scope, {
      action: 'message.sent',
      entity: 'message',
      entityId: row.id,
      diff: { conversationId: conv.id },
    })
  })
}

/** «Contéstale» sin texto: la IA prepara la respuesta al último mensaje del cliente. */
async function draftReply(ctx: ActionCtx, ref: string, lead: LeadRef, instructions: string) {
  const ai = ctx.deps.integrations.ai
  if (!ai.runCopilot || !lead.conversationId) return null
  const conversationId = lead.conversationId
  const history = await ctx.scope.db.read((tx) =>
    tx
      .select({ role: messages.role, content: messages.content })
      .from(messages)
      .where(eq(messages.conversationId, conversationId))
      .orderBy(messages.createdAt),
  )
  const started = Date.now()
  const out = await ai
    .runCopilot({
      llm: await resolveLlmChain(ctx.deps),
      mode: 'draft_reply',
      tenant: {
        id: ctx.scope.auth.tenant.id,
        name: ctx.scope.auth.tenant.name,
        timezone: ctx.timezone,
      },
      now: ctx.now.toISOString(),
      member: { name: ctx.member.name, can_edit: true },
      message: { text: instructions, quoted_text: null, images: 0 },
      history: [],
      capabilities: [],
      editable_fields: [],
      properties: [],
      leads: [],
      appointments: [],
      escalations: [],
      team: [],
      owners: [],
      pending: null,
      draft: {
        lead: ref,
        lead_name: lead.name,
        instructions: instructions || null,
        messages: history
          .filter((m) => m.role === 'user' || m.role === 'assistant')
          .slice(-20)
          .map((m) => ({ role: m.role as 'user' | 'assistant', text: m.content.slice(0, 1500) })),
      },
    })
    .catch(() => null)
  // Auditoría M6: el borrador también es consumo de IA del copiloto.
  await recordAiUsage(ctx.deps, {
    tenantId: ctx.scope.auth.tenant.id,
    source: 'copilot',
    leadId: lead.leadId,
    conversationId,
    version: null,
    usage: out?.usage ?? null,
    tools: [],
    durationMs: Date.now() - started,
    outcome: out && !out.fallback ? 'ok' : out ? 'fallback' : 'error',
    timezone: ctx.timezone,
    occurredAt: ctx.now,
  })
  // Auditoría 2 (H-URL): el borrador de la IA tampoco puede colar enlaces externos.
  const text = out?.text?.trim()
  return text ? aiTextGuard(ctx.deps.env.PUBLIC_APP_URL)(text) : null
}

async function prepareMessage(
  ctx: ActionCtx,
  params: Record<string, unknown>,
  kind: 'send_message' | 'resume_and_reply',
): Promise<Prepared> {
  const found = await leadForMessage(ctx, params)
  if (!found.ok) return found.prepared
  const lead = found.lead
  // (P16): está en el CRM pero nunca escribió → se propone abrirle un chat nuevo.
  if (!lead.conversationId && kind === 'send_message') {
    return prepareNewChat(ctx, lead, str(params.text, 4000))
  }
  if (!lead.conversationId) {
    return refuse(
      `${who(lead)} todavía no tiene chat con la línea (nunca nos ha escrito): no hay nada que contestarle. Si quieres, pídeme que le escriba un primer mensaje.`,
      'not_found',
    )
  }
  let text = str(params.text, 4000)
  if (!text && kind === 'resume_and_reply') {
    text = (await draftReply(ctx, String(params.lead), lead, str(params.instructions, 1000))) ?? ''
    if (!text) {
      return refuse(
        'No pude preparar la respuesta (la IA no respondió). Dime qué le contesto y se lo envío.',
        'ai_unavailable',
      )
    }
  }
  if (!text) return refuse('¿Qué le escribo?')
  const blocked = await sendBlock(ctx, lead.conversationId, who(lead))
  if (blocked?.code === 'contact_hours') {
    // (B22): fuera de la franja, el mensaje ya preparado y desde cuándo se puede enviar.
    const why = `${who(lead)} no ha escrito de último y ahora estamos fuera del horario permitido para escribirle`
    return refuse(outOfHoursText(ctx, why, text), blocked.code)
  }
  if (blocked) return refuse(blocked.reply, blocked.code)
  const head =
    kind === 'resume_and_reply'
      ? `🤖 Encender el Empleado IA en el chat de ${who(lead)} y responderle:`
      : `💬 Enviarle a ${who(lead)}:`
  return {
    ok: true,
    op: {
      kind,
      payload: {
        leadId: lead.leadId,
        conversationId: lead.conversationId,
        leadName: lead.name,
        text,
      },
      summary: [head, `«${text}»`],
    },
  }
}

export const sendMessage: ActionDef = {
  kind: 'send_message',
  description:
    'Enviarle a un cliente un mensaje (dictado o mejorado) por su chat, como desde la Bandeja. Si el cliente nunca escribió, el sistema propone abrirle un chat nuevo (no busques otra acción). Cliente: L1… o lead_name/lead_phone.',
  params: '{"lead": "L1", "lead_name": null, "text": "mensaje para el cliente"}',
  prepare: (ctx, params) => prepareMessage(ctx, params, 'send_message'),
  async execute(ctx, p) {
    if (p.newChat === true) return executeNewChat(ctx, p)
    await sendToClient(ctx, String(p.conversationId), String(p.text), nameOf(p))
    return `✅ Mensaje enviado a ${p.leadName ?? 'el cliente'}`
  },
}

export const resumeAndReply: ActionDef = {
  kind: 'resume_and_reply',
  description:
    'Encender el Empleado IA en el chat de un cliente y responderle YA: con el texto dictado (mejorado) o, si no lo dan, uno que prepara la IA sobre su último mensaje (instructions = lo que pidió el equipo).',
  params: '{"lead": "L1", "text": "opcional", "instructions": "opcional"}',
  prepare: (ctx, params) => prepareMessage(ctx, params, 'resume_and_reply'),
  async execute(ctx, p) {
    // Primero la respuesta (si falla, no se enciende nada); después encenderlo. Si lo segundo
    // falla se dice exactamente qué quedó hecho.
    await sendToClient(ctx, String(p.conversationId), String(p.text), nameOf(p))
    try {
      await resumeConversationBot(ctx.scope, String(p.conversationId))
    } catch (err) {
      return `⚠️ ${await failLine(ctx, 'resume_bot', err)}`
    }
    return `✅ Respondí a ${p.leadName ?? 'el cliente'} y el Empleado IA quedó encendido en su chat`
  },
}
