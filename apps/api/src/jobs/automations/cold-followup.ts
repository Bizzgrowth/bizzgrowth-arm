import {
  CLIENT_AUTOMATION_BLOCK_TEXT,
  type ClientAutomationBlock,
  DEFERRING_AUTOMATION_BLOCKS,
} from '@inmobiliaria/contracts'
import { eq } from 'drizzle-orm'
import { conversations, leads } from '../../db/schema'
import { errorMessage } from '../../integrations/http'
import { FOLLOWUP_TEMPLATE_NAME } from '../../integrations/whatsapp'
import { auditSystem } from '../../lib/audit'
import { resolveLlmChain } from '../../modules/ai-providers/chain'
import { safeTimezone } from '../../modules/appointments/rules'
import { readPublishedAssistantConfig } from '../../modules/assistant/runtime'
import { assistantName } from '../../modules/leads/name'
import { enabledTenants } from '../../modules/messaging/automations'
import {
  claimCold,
  coldCandidates,
  followupContext,
  setColdStatus,
} from '../../modules/messaging/client-automations/followup-data'
import { followupTemplate } from '../../modules/messaging/client-automations/followup-template'
import { clientAutomationGate } from '../../modules/messaging/client-automations/gates'
import {
  sendAutomationTemplate,
  sendAutomationText,
} from '../../modules/messaging/client-automations/send'
import { contactOf } from '../../modules/messaging/pipeline/resume-gates'
import { botCtx, logStep, tenantInfo } from '../../modules/messaging/store'
import type { JobDeps } from './shared'

/*
 * SEGUIMIENTO ÚNICO de clientes fríos (automatización `cold_followup`, apagada por
 * defecto; Empleado IA › Automatizaciones). Candidatas en `followup-data.ts`; compuertas comunes
 * en `client-automations/gates.ts` (fuera de la franja legal o con el tope diario se APLAZA a la
 * siguiente pasada; lo demás —chat tomado, IA en pausa, equipo, excluido, spam, ventana de 24 h
 * de Meta sin plantilla aprobada— deja la marca y no se reintenta). El mensaje lo redacta la IA
 * barata (`/automations/followup`, DeepSeek en producción) con el historial, la memoria y los
 * inmuebles nuevos; si la IA dice que no hubo intención real, no se envía nada. Todo queda
 * auditado (`automation.cold_followup.*`) y en el monitor.
 * por la API oficial fuera de 24 h, con `seguimiento_cliente` APROBADA en esa vía, sale la
 * plantilla (nombre del cliente, del Empleado IA y de la inmobiliaria) en vez del texto de la IA
 * (la IA igual decide si hubo intención); sin aprobar, `window_closed` con su estado en la traza.
 */

export async function sendColdFollowups(deps: JobDeps): Promise<number> {
  const now = deps.integrations.clock.now()
  const tenants = await deps.data.withSystem((tx) => enabledTenants(tx, 'cold_followup'))
  let sent = 0
  for (const { tenantId, config } of tenants) {
    try {
      sent += await tenantFollowups(deps, tenantId, config.days, now)
    } catch (err) {
      deps.logger.warn({ err: errorMessage(err), tenantId }, 'seguimiento de clientes fríos falló')
    }
  }
  return sent
}

async function tenantFollowups(deps: JobDeps, tenantId: string, days: number, now: Date) {
  const setup = await deps.data.withTenant(botCtx(tenantId), async (tx) => ({
    candidates: await coldCandidates(tx, tenantId, days, now),
    info: await tenantInfo(tx, tenantId),
    nodes: (await readPublishedAssistantConfig(tx, tenantId)).config.nodes,
  }))
  if (!setup.info) return 0
  let sent = 0
  for (const c of setup.candidates) {
    const ok = await followOne(deps, tenantId, c, {
      info: setup.info,
      style: setup.nodes.style,
      assistantName: setup.nodes.welcome.assistant_name,
      days,
      now,
    })
    if (ok) sent++
  }
  return sent
}

type Setup = {
  info: NonNullable<Awaited<ReturnType<typeof tenantInfo>>>
  style: { address_as: 'tu' | 'usted'; emojis: 'none' | 'few' | 'normal' }
  /** Nombre del Empleado IA (Bienvenida), para la plantilla de Meta. */
  assistantName: string | null
  days: number
  now: Date
}

async function record(
  deps: JobDeps,
  tenantId: string,
  c: { conversationId: string; leadId: string },
  outcome: 'sent' | 'skipped',
  reason: ClientAutomationBlock | null,
  extra: Record<string, unknown> = {},
) {
  await deps.data.withSystem((tx) =>
    auditSystem(tx, {
      tenantId,
      action: `automation.cold_followup.${outcome}`,
      entity: 'conversation',
      entityId: c.conversationId,
      diff: {
        leadId: c.leadId,
        reason,
        ...(reason ? { detail: CLIENT_AUTOMATION_BLOCK_TEXT[reason] } : {}),
        ...extra,
      },
    }),
  )
  await logStep(deps, {
    tenantId,
    leadId: c.leadId,
    step: 'send_whatsapp',
    status: outcome === 'sent' ? 'ok' : 'skipped',
    details: { automation: 'cold_followup', reason, ...extra },
  })
}

async function followOne(
  deps: JobDeps,
  tenantId: string,
  c: Awaited<ReturnType<typeof coldCandidates>>[number],
  s: Setup,
): Promise<boolean> {
  const rows = await deps.data.withTenant(botCtx(tenantId), async (tx) => {
    const [conv] = await tx
      .select()
      .from(conversations)
      .where(eq(conversations.id, c.conversationId))
    const [lead] = await tx.select().from(leads).where(eq(leads.id, c.leadId))
    return conv && lead ? { conv, lead } : null
  })
  if (!rows) return false
  const gate = await clientAutomationGate(deps, {
    tenantId,
    ...rows,
    now: s.now,
    template: FOLLOWUP_TEMPLATE_NAME,
  })
  if (!gate.ok) {
    // Fuera de la franja o con el tope: se intenta en la siguiente pasada (sin marca).
    if (DEFERRING_AUTOMATION_BLOCKS.includes(gate.block)) return false
    const claimed = await deps.data.withTenant(botCtx(tenantId), (tx) =>
      claimCold(tx, c.conversationId, c.lastUserMessageId, s.now, 'skipped', gate.block),
    )
    // con la ventana cerrada, la traza dice en qué estado está la plantilla en Meta.
    const tpl = gate.templateStatus
      ? { template: FOLLOWUP_TEMPLATE_NAME, templateStatus: gate.templateStatus }
      : {}
    if (claimed) await record(deps, tenantId, c, 'skipped', gate.block, tpl)
    return false
  }
  const claimed = await deps.data.withTenant(botCtx(tenantId), (tx) =>
    claimCold(tx, c.conversationId, c.lastUserMessageId, s.now, 'drafting'),
  )
  if (!claimed) return false
  const ai = deps.integrations.ai.automations
  let draft: Awaited<ReturnType<NonNullable<typeof ai>['followup']>> | null = null
  try {
    if (!ai) throw new Error('servicio de IA sin /automations')
    const ctx = await deps.data.withTenant(botCtx(tenantId), (tx) =>
      followupContext(tx, {
        tenantId,
        leadId: c.leadId,
        conversationId: c.conversationId,
        name: assistantName(rows.lead),
        preferences: rows.lead.preferences,
        since: c.lastAt,
      }),
    )
    draft = await ai.followup({
      llm: await resolveLlmChain(deps),
      tenant: { name: s.info.name, timezone: safeTimezone(s.info.settings.timezone) },
      ...ctx,
      silent_days: Math.max(1, Math.round((s.now.getTime() - c.lastAt.getTime()) / 86_400_000)),
      style: { address_as: s.style.address_as, emojis: s.style.emojis },
      now: s.now.toISOString(),
    })
  } catch (err) {
    deps.logger.warn({ err: errorMessage(err), tenantId }, 'la IA no redactó el seguimiento')
  }
  const text = draft?.text.trim() ?? ''
  if (!draft || (draft.send && !text)) {
    await deps.data.withTenant(botCtx(tenantId), (tx) =>
      setColdStatus(tx, c.conversationId, 'skipped', 'ai_failed'),
    )
    await record(deps, tenantId, c, 'skipped', 'ai_failed')
    return false
  }
  if (!draft.send) {
    await deps.data.withTenant(botCtx(tenantId), (tx) =>
      setColdStatus(tx, c.conversationId, 'skipped', 'no_intent'),
    )
    await record(deps, tenantId, c, 'skipped', 'no_intent', { why: draft.reason.slice(0, 300) })
    return false
  }
  const { channelType } = contactOf(rows.lead)
  const target = {
    tenantId,
    leadId: c.leadId,
    channel: gate.channel,
    channelType,
    address: gate.address,
  }
  const res = gate.template
    ? await sendAutomationTemplate(
        deps,
        target,
        'cold_followup',
        followupTemplate({
          clientName: assistantName(rows.lead),
          assistantName: s.assistantName,
          tenantName: s.info.name,
          now: s.now,
        }),
      )
    : await sendAutomationText(deps, target, 'cold_followup', text.slice(0, 1000))
  await deps.data.withTenant(botCtx(tenantId), (tx) =>
    setColdStatus(tx, c.conversationId, res.ok ? 'sent' : 'failed', res.ok ? null : 'no_channel'),
  )
  await record(deps, tenantId, c, res.ok ? 'sent' : 'skipped', res.ok ? null : 'no_channel', {
    propertyId: draft.property_id,
    ...(gate.template ? { template: gate.template } : {}),
    tokens: draft.usage ? draft.usage.tokens_in + draft.usage.tokens_out : null,
  })
  return res.ok
}
