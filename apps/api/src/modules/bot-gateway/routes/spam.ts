import { ok, type SpamCategory } from '@inmobiliaria/contracts'
import type { Context } from 'hono'
import { errors } from '../../../lib/errors'
import { agentMarkSpam, SPAM_REFUSAL_TEXT, spamSettingsFor } from '../../messaging/spam'
import { logStep } from '../../messaging/store'
import { assertTenant, type BotEnv, requireTurn } from '../auth'
import * as s from '../schemas'
import { type BotRouteContext, type BotRouter, jsonBody, parse } from './shared'

/*
 * `POST /mark-spam` (herramienta `marcar_spam`, ESCRITURA con turno obligatorio). La IA
 * propone y la API decide (`messaging/spam/agent.ts`): con interés inmobiliario, cliente conocido,
 * «No es spam» previo o el detector apagado responde 409 con la instrucción para la IA («no es
 * spam, atiéndelo normal») y NO marca nada. Marcado: pausa `spam` + nota interna, sin escalar.
 * El turno termina sin enviar nada al cliente (la IA devuelve `skipped_reason: bot_paused`).
 * `pausar_conversacion` con motivo `spam` pasa por aquí mismo (misma validación).
 */

export async function markSpamFromAgent(
  c: Context<BotEnv>,
  { deps, run, now }: BotRouteContext,
  body: { tenant_id: string; category: SpamCategory; detail: string },
) {
  assertTenant(c.var.bot, body.tenant_id)
  const turn = requireTurn(c.var.bot)
  const settings = await spamSettingsFor(deps, turn.tenantId)
  const result = await run(turn.tenantId, (tx) =>
    agentMarkSpam(
      tx,
      {
        tenantId: turn.tenantId,
        leadId: turn.leadId,
        conversationId: turn.conversationId,
        category: body.category,
        detail: body.detail,
        now: now(),
      },
      settings,
    ),
  )
  if (result.status === 'not_found') throw errors.notFound('Conversación')
  if (result.status === 'refused') {
    if (turn.mode !== 'test')
      await logStep(deps, {
        tenantId: turn.tenantId,
        phone: turn.phone,
        leadId: turn.leadId,
        step: 'spam_check',
        status: 'skipped',
        details: { reason: 'spam_refused', refusal: result.refusal, category: body.category },
      })
    throw errors.conflict(SPAM_REFUSAL_TEXT[result.refusal], { reason: result.refusal })
  }
  // El chat de prueba no deja rastro (todo lo de arriba se deshizo en test-mode.ts).
  if (turn.mode !== 'test')
    await logStep(deps, {
      tenantId: turn.tenantId,
      phone: turn.phone,
      leadId: turn.leadId,
      step: 'spam_check',
      status: 'blocked',
      details: {
        reason: 'spam',
        kind: 'agent',
        category: body.category,
        detail: body.detail,
        source: 'agent',
      },
    })
  return c.json(
    ok({
      marked: true,
      already_marked: result.alreadyMarked,
      conversation_id: result.conversationId,
    }),
  )
}

export function registerSpamRoutes(r: BotRouter, ctx: BotRouteContext) {
  r.post('/mark-spam', async (c) =>
    markSpamFromAgent(c, ctx, parse(s.markSpamSchema, await jsonBody(c))),
  )
}
