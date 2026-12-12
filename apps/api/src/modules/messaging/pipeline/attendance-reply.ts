import type { MessageChoice } from '@inmobiliaria/contracts'
import {
  attendanceFromChoice,
  parseAttendanceReply,
  pendingConfirmation,
  recordAttendance,
} from '../appointments'
import { handleFollowupReply } from '../client-automations/followup-reply'
import { handleSurveyReply } from '../client-automations/survey-reply'
import { botCtx, logStep } from '../store'
import type { PipelineDeps } from './shared'

/*
 * Gancho SÍ/NO del recordatorio de 24 h en el mensaje entrante. Corre ANTES del turno de
 * la IA y no lo reemplaza: registra la respuesta (botón o texto corto inequívoco, ver
 * `appointments/attendance.ts`) y el turno sigue normal, con la cita ya actualizada en el
 * contexto, para que la IA redacte la respuesta (natural, no fija) sabiendo qué quedó.
 * Un botón de una cita de OTRO lead se ignora (mismo trato que una cita inexistente).
 * la elección del menú «Sí, voy» / «Reprogramar» (cualquier vía) tiene prioridad.
 * si no fue una respuesta a la confirmación, puede serlo a la encuesta de la visita.
 * o a los botones de la plantilla del seguimiento en frío («Ya no busco» = baja).
 */

export interface AttendanceReplyInput {
  tenantId: string
  leadId: string
  phone: string
  buttonPayload: string | null | undefined
  text: string
  now: Date
  /** opción de un menú vigente que eligió (o null). */
  choice?: MessageChoice | null
}

/** confirmación de la cita, encuesta de la visita o botones del seguimiento. */
export async function handleAutomationReplies(
  deps: PipelineDeps,
  input: AttendanceReplyInput,
): Promise<void> {
  if (await handleAttendanceReply(deps, input)) return
  if (await handleFollowupReply(deps, { ...input, choice: input.choice ?? null })) return
  await handleSurveyReply(deps, { ...input, choice: input.choice ?? null })
}

/** `true` si registró una respuesta. Nunca lanza (si falla, la IA lo resuelve en el turno). */
export async function handleAttendanceReply(
  deps: PipelineDeps,
  input: AttendanceReplyInput,
): Promise<boolean> {
  const parsed =
    attendanceFromChoice(input.choice?.optionId) ??
    (input.choice ? null : parseAttendanceReply(input.buttonPayload, input.text))
  if (!parsed) return false
  try {
    const result = await deps.data.withTenant(botCtx(input.tenantId), async (tx) => {
      const appointmentId =
        parsed.appointmentId ?? (await pendingConfirmation(tx, input.leadId, input.now))
      if (!appointmentId) return null
      return recordAttendance(tx, {
        tenantId: input.tenantId,
        appointmentId,
        leadId: input.leadId,
        response: parsed.response,
        via: parsed.appointmentId && input.choice?.via !== 'text' ? 'button' : 'text',
        now: input.now,
      })
    })
    if (result?.kind !== 'recorded') return false
    await logStep(deps, {
      tenantId: input.tenantId,
      phone: input.phone,
      leadId: input.leadId,
      step: 'lead_context',
      status: 'ok',
      details: {
        reason: 'attendance_reply',
        recorded: result.recorded,
        already: result.already,
        appointmentId: result.appointmentId,
      },
    })
    return !result.already
  } catch (err) {
    deps.logger.warn({ err, tenantId: input.tenantId }, 'no se pudo registrar la respuesta SÍ/NO')
    return false
  }
}
