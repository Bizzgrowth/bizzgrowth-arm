import { ok } from '@inmobiliaria/contracts'
import { and, eq } from 'drizzle-orm'
import { leads } from '../../../db/schema'
import { errors } from '../../../lib/errors'
import { holdsConversation } from '../../escalations/hold'
import { createEscalationDedup } from '../../messaging/escalations'
import { searchLeadHistory } from '../../messaging/memory'
import { activeConversation, insertMessage, tenantInfo } from '../../messaging/store'
import { assertTenant, assertTurnLead, requireTurn } from '../auth'
import * as s from '../schemas'
import { type BotRouteContext, type BotRouter, jsonBody, parse } from './shared'

// Conversación y tenant: registro de mensajes (legado), escalaciones (B.7), historial del lead
// (B.11) y configuración pública del tenant.

export function registerConversationRoutes(r: BotRouter, { deps, run, now }: BotRouteContext) {
  // Legado: registrar un mensaje (el pipeline de la API ya registra; se mantiene por paridad).
  r.post('/log-conversation', async (c) => {
    const body = parse(s.logConversationSchema, await jsonBody(c))
    assertTenant(c.var.bot, body.tenant_id)
    assertTurnLead(c.var.bot, { leadId: body.lead_id })
    const out = await run(body.tenant_id, async (tx) => {
      const [lead] = await tx
        .select({ id: leads.id })
        .from(leads)
        .where(and(eq(leads.id, body.lead_id), eq(leads.tenantId, body.tenant_id)))
      if (!lead) throw errors.notFound('Lead')
      const conv = await activeConversation(tx, body.tenant_id, lead.id)
      const msg = await insertMessage(tx, {
        tenantId: body.tenant_id,
        conversationId: conv.id,
        leadId: lead.id,
        role: body.message.role,
        content: body.message.content,
        whatsappMessageId: body.message.whatsapp_message_id ?? null,
      })
      return { conversation_id: conv.id, message_id: msg.id }
    })
    return c.json(ok(out))
  })

  // B.7
  r.post('/create-escalation', async (c) => {
    const body = parse(s.createEscalationSchema, await jsonBody(c))
    assertTenant(c.var.bot, body.tenant_id)
    // SEC-27: sin lead en el cuerpo, la escalación es del lead del turno (nunca "sin lead").
    const turn = assertTurnLead(c.var.bot, {
      leadId: body.lead_id,
      conversationId: body.conversation_id,
    })
    let outcome: Awaited<ReturnType<typeof createEscalationDedup>>
    try {
      outcome = await run(body.tenant_id, async (tx) =>
        createEscalationDedup(
          tx,
          body.tenant_id,
          {
            leadId: body.lead_id ?? turn.leadId,
            conversationId: body.conversation_id ?? null,
            propertyId: body.property_id ?? null,
            reason: body.reason,
            reasonDetail: body.reason_detail ?? null,
            problemCategory: body.problem_category ?? null,
            priority: body.priority,
            origin: body.origin,
            reporterName: body.reporter_name ?? null,
            hold: await holdsConversation(tx, body.tenant_id, body.reason),
          },
          now(),
        ),
      )
    } catch (err) {
      if ((err as { code?: string }).code === 'LEAD_NOT_FOUND') throw errors.notFound('Lead')
      throw err
    }
    if (!outcome.created) {
      return c.json({
        success: true,
        action: 'updated',
        deduplicated: true,
        source: outcome.source,
        data: {
          escalation_id: outcome.escalation.id,
          ticket_number: outcome.escalation.ticketNumber,
          history_count: outcome.historyCount,
        },
      })
    }
    const e = outcome.escalation
    return c.json(
      ok({
        escalation_id: e.id,
        ticket_number: e.ticketNumber,
        // false = informativa; el Empleado IA sigue atendiendo en este chat.
        paused: outcome.paused,
        escalation: {
          id: e.id,
          ticket_number: e.ticketNumber,
          reason: e.reason,
          priority: e.priority,
          status: e.status,
          origin: e.origin,
          ...(outcome.lead ? { lead: outcome.lead } : {}),
        },
      }),
      201,
    )
  })

  // B.11 — historial literal de ESTE lead para la herramienta `consultar_historial`. El alcance
  // (tenant + lead) sale SOLO de la credencial del turno; el cuerpo no puede elegir otro chat.
  r.post('/search-history', async (c) => {
    const body = parse(s.searchHistorySchema, await jsonBody(c))
    assertTenant(c.var.bot, body.tenant_id)
    const turn = requireTurn(c.var.bot)
    const data = await run(turn.tenantId, async (tx) => {
      const info = await tenantInfo(tx, turn.tenantId)
      return searchLeadHistory(
        tx,
        { tenantId: turn.tenantId, leadId: turn.leadId },
        {
          query: body.query,
          role: body.role,
          dateFrom: body.date_from,
          dateTo: body.date_to,
          page: body.page,
          pageSize: body.page_size,
          timezone: info?.settings.timezone ?? 'America/Bogota',
        },
      )
    })
    return c.json(ok(data))
  })

  // Legado: configuración pública del tenant para el bot (sin secretos).
  r.post('/get-tenant-config', async (c) => {
    const body = parse(s.tenantOnlySchema, await jsonBody(c))
    assertTenant(c.var.bot, body.tenant_id)
    const info = await run(body.tenant_id, (tx) => tenantInfo(tx, body.tenant_id))
    if (!info) throw errors.notFound('Tenant')
    return c.json(
      ok({
        id: info.id,
        name: info.name,
        slug: info.slug,
        bot_prompt: info.botPrompt,
        bot_enabled: info.settings.bot_enabled,
        timezone: info.settings.timezone,
        currency: info.settings.default_currency,
        public_catalog_url: `${deps.env.PUBLIC_APP_URL.replace(/\/+$/, '')}/p/${info.slug}/propiedades`,
      }),
    )
  })

  // `check-stale-conversations` (legado) se retiró: cerraba conversaciones de OTROS leads
  // con la sola clave de servicio. El cron `closeStaleConversations` lo sigue haciendo para todos.
}
