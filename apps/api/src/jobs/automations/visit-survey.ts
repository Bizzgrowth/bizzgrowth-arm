import {
  CLIENT_AUTOMATION_BLOCK_TEXT,
  type ClientAutomationBlock,
  DEFERRING_AUTOMATION_BLOCKS,
  SURVEY_RATING_TITLES,
  surveyRatingOptionId,
} from '@inmobiliaria/contracts'
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm'
import { appointments, conversations, leads, properties, visitSurveys } from '../../db/schema'
import { errorMessage } from '../../integrations/http'
import { auditSystem } from '../../lib/audit'
import { assistantName } from '../../modules/leads/name'
import { enabledTenants } from '../../modules/messaging/automations'
import { clientAutomationGate } from '../../modules/messaging/client-automations/gates'
import { sendAutomationMenu } from '../../modules/messaging/client-automations/send'
import { SURVEY_ANSWER_HOURS } from '../../modules/messaging/client-automations/survey-reply'
import { contactOf } from '../../modules/messaging/pipeline/resume-gates'
import { botCtx, logStep } from '../../modules/messaging/store'
import { HOUR, type JobDeps } from './shared'

/*
 * ENCUESTA DE SATISFACCIÓN después de la visita (automatización `visit_survey`, apagada
 * por defecto). Cita `completed` (el asesor la marcó «Realizada»), `delay_hours` después de la
 * hora de la visita + su duración, de los últimos 3 días. UNA por cita: la fila de
 * `visit_surveys` (única por cita) se inserta ANTES de enviar; dos workers no preguntan dos veces.
 * Las compuertas son las comunes (`gates.ts`): fuera de la franja legal o con el tope diario se
 * aplaza; el resto la deja `skipped` con el motivo (auditado). El mensaje es un menú 1–5 ( * lista por la API oficial, numerado por QR); la respuesta la interpreta `survey-reply.ts`.
 */

const LOOKBACK = 3 * 24 * HOUR
const MAX_PER_RUN = 30

export async function sendVisitSurveys(deps: JobDeps): Promise<number> {
  const now = deps.integrations.clock.now()
  const tenants = await deps.data.withSystem((tx) => enabledTenants(tx, 'visit_survey'))
  let sent = 0
  for (const { tenantId, config } of tenants) {
    try {
      sent += await tenantSurveys(deps, tenantId, config.delay_hours, now)
    } catch (err) {
      deps.logger.warn({ err: errorMessage(err), tenantId }, 'encuesta después de la visita falló')
    }
  }
  return sent
}

async function tenantSurveys(deps: JobDeps, tenantId: string, delayHours: number, now: Date) {
  const due = await deps.data.withTenant(botCtx(tenantId), (tx) =>
    tx
      .select({
        appt: appointments,
        title: properties.title,
      })
      .from(appointments)
      .leftJoin(properties, eq(properties.id, appointments.propertyId))
      .leftJoin(visitSurveys, eq(visitSurveys.appointmentId, appointments.id))
      .where(
        and(
          eq(appointments.tenantId, tenantId),
          eq(appointments.status, 'completed'),
          isNull(visitSurveys.id),
          gt(appointments.scheduledAt, new Date(now.getTime() - LOOKBACK)),
          sql`${appointments.scheduledAt} + make_interval(mins => ${appointments.durationMinutes}, hours => ${delayHours}) <= ${now.toISOString()}::timestamptz`,
        ),
      )
      .orderBy(appointments.scheduledAt)
      .limit(MAX_PER_RUN),
  )
  let sent = 0
  for (const d of due) if (await surveyOne(deps, tenantId, d.appt, d.title, now)) sent++
  return sent
}

type Appt = typeof appointments.$inferSelect

async function audit(
  deps: JobDeps,
  tenantId: string,
  appt: Appt,
  outcome: 'sent' | 'skipped',
  reason: ClientAutomationBlock | null,
) {
  await deps.data.withSystem((tx) =>
    auditSystem(tx, {
      tenantId,
      action: `automation.visit_survey.${outcome}`,
      entity: 'appointment',
      entityId: appt.id,
      diff: {
        leadId: appt.leadId,
        reason,
        ...(reason ? { detail: CLIENT_AUTOMATION_BLOCK_TEXT[reason] } : {}),
      },
    }),
  )
  await logStep(deps, {
    tenantId,
    leadId: appt.leadId,
    step: 'send_whatsapp',
    status: outcome === 'sent' ? 'ok' : 'skipped',
    details: { automation: 'visit_survey', appointmentId: appt.id, reason },
  })
}

/** Inserta la fila (reclamo atómico). null = ya existía (otro worker o ya se hizo). */
async function claim(
  deps: JobDeps,
  tenantId: string,
  appt: Appt,
  status: 'sent' | 'skipped',
  reason: ClientAutomationBlock | null,
  now: Date,
): Promise<string | null> {
  const [row] = await deps.data.withTenant(botCtx(tenantId), (tx) =>
    tx
      .insert(visitSurveys)
      .values({
        tenantId,
        appointmentId: appt.id,
        leadId: appt.leadId,
        propertyId: appt.propertyId,
        assignedTo: appt.assignedTo,
        status,
        skipReason: reason,
        sentAt: status === 'sent' ? now : null,
      })
      .onConflictDoNothing({ target: visitSurveys.appointmentId })
      .returning({ id: visitSurveys.id }),
  )
  return row?.id ?? null
}

async function surveyOne(
  deps: JobDeps,
  tenantId: string,
  appt: Appt,
  title: string | null,
  now: Date,
): Promise<boolean> {
  const rows = await deps.data.withTenant(botCtx(tenantId), async (tx) => {
    const [lead] = await tx.select().from(leads).where(eq(leads.id, appt.leadId))
    const [conv] = await tx
      .select()
      .from(conversations)
      .where(and(eq(conversations.leadId, appt.leadId), isNull(conversations.deletedAt)))
      .orderBy(desc(conversations.lastMessageAt), desc(conversations.createdAt))
      .limit(1)
    return lead && conv ? { lead, conv } : null
  })
  if (!rows) {
    if (await claim(deps, tenantId, appt, 'skipped', 'no_channel', now)) {
      await audit(deps, tenantId, appt, 'skipped', 'no_channel')
    }
    return false
  }
  const gate = await clientAutomationGate(deps, { tenantId, ...rows, now })
  if (!gate.ok) {
    if (DEFERRING_AUTOMATION_BLOCKS.includes(gate.block)) return false
    if (await claim(deps, tenantId, appt, 'skipped', gate.block, now)) {
      await audit(deps, tenantId, appt, 'skipped', gate.block)
    }
    return false
  }
  const surveyId = await claim(deps, tenantId, appt, 'sent', null, now)
  if (!surveyId) return false
  const name = assistantName(rows.lead)
  const place = title ? `*${title}*` : 'la propiedad'
  const body = [
    `${name ? `Hola ${name}, ¡gracias` : '¡Gracias'} por visitar ${place}!`,
    '¿Cómo calificarías la visita de 1 a 5? Si quieres, cuéntanos en el mismo mensaje qué te pareció: nos ayuda a mejorar.',
  ].join(' ')
  const { channelType } = contactOf(rows.lead)
  const res = await sendAutomationMenu(
    deps,
    { tenantId, leadId: appt.leadId, channel: gate.channel, channelType, address: gate.address },
    'visit_survey',
    {
      body,
      kind: 'list',
      button: 'Calificar',
      options: SURVEY_RATING_TITLES.map((t, i) => ({
        id: surveyRatingOptionId(surveyId, i + 1),
        title: t,
      })),
    },
    {
      intro: '¿Cómo calificarías la visita de 1 a 5?',
      expiresMinutes: SURVEY_ANSWER_HOURS * 60,
      extra: { surveyId },
    },
  )
  if (!res.ok) {
    await deps.data.withTenant(botCtx(tenantId), (tx) =>
      tx
        .update(visitSurveys)
        .set({ status: 'skipped', skipReason: 'no_channel', sentAt: null })
        .where(eq(visitSurveys.id, surveyId)),
    )
  }
  await audit(deps, tenantId, appt, res.ok ? 'sent' : 'skipped', res.ok ? null : 'no_channel')
  return res.ok
}
