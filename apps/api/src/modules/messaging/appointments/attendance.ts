import type { AppointmentStatus } from '@inmobiliaria/contracts'
import { and, desc, eq, gt, inArray, sql } from 'drizzle-orm'
import type { Tx } from '../../../db/client'
import { appointments } from '../../../db/schema'
import { emitDomainEvent } from '../../../lib/domain-events'
import { publishEvent } from '../../../realtime/hub'
import { cancellationFields } from '../../appointments/cancellation'
import { readPublishedAssistantConfig } from '../../assistant/runtime'

/*
 * RESPUESTA SÍ/NO al recordatorio de 24 h (ASISTENTE-CONFIGURABLE.md §8):
 *  1. botón de la plantilla (`appt_confirm:<id>` / `appt_decline:<id>`) → se registra sin IA;
 *  2. texto corto inequívoco (≤ 4 palabras: "sí", "confirmo", "dale" / "no", "no puedo",
 *     "cancela") dentro de las 20 h siguientes al recordatorio → igual;
 *  3. cualquier otro texto → turno normal de la IA, que ve "confirmación pendiente" en el
 *     contexto y usa la herramienta `confirmar_asistencia` (`/internal/bot/confirm-attendance`).
 * En los tres casos la IA redacta la respuesta sabiendo qué se registró (las citas del contexto
 * llevan `client_confirmation`).
 * NO (la visita no se cancela sola sin una regla de la inmobiliaria):
 *  - `decline_cancels` apagado (por defecto): la cita SIGUE agendada con `client_confirmation =
 *    'declined'`, el asesor recibe el aviso «dijo que no podrá ir» (`appointment.client_declined`)
 *    y el Empleado IA le ofrece reagendar o, si el cliente lo pide, cancelarla; no salen más
 *    recordatorios de esa cita;
 *  - encendido: cita cancelada por el cliente (no cuenta como tardía [S, pregunta 7]) + aviso
 *    interno al asesor (`appointment.cancelled`, que no le escribe al cliente) y la IA ofrece
 *    reagendar.
 * un SÍ nuevo emite `appointment.client_confirmed` y el equipo recibe el aviso (editable en
 * Configuración › Notificaciones, como el del NO).
 * (`offer_reschedule` del nodo): la confirmación sale con «Sí, voy» / «Reprogramar» (menú de
 * ; la elección llega como `menu:appt_confirm:<id>` / `menu:appt_reschedule:<id>`). «Reprogramar»
 * deja la cita AGENDADA con `client_confirmation = 'reschedule_requested'`, avisa al asesor
 * (`appointment.client_declined` con `reschedule`) y el Empleado IA le ofrece los horarios libres
 * (`reprogramar_cita`, el mismo cálculo de agenda). Nunca cancela. Sin respuesta no pasa nada.
 */

export type AttendanceResponse = 'yes' | 'no' | 'reschedule'

const CHOICE = /^menu:appt_(confirm|reschedule):([0-9a-f-]{36})$/i

/** elección del menú «Sí, voy» / «Reprogramar» (cualquier vía: botón, número, texto). */
export function attendanceFromChoice(
  optionId: string | null | undefined,
): { response: AttendanceResponse; appointmentId: string } | null {
  const m = CHOICE.exec(optionId?.trim() ?? '')
  if (!m?.[2]) return null
  return { response: m[1]?.toLowerCase() === 'confirm' ? 'yes' : 'reschedule', appointmentId: m[2] }
}

/** Ventana para tomar un texto corto como respuesta al recordatorio. */
export const ATTENDANCE_TEXT_WINDOW_HOURS = 20

const normalize = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9ñ\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

const YES = new Set([
  'si',
  'sii',
  'siii',
  'si senor',
  'si senora',
  'si claro',
  'claro',
  'claro que si',
  'confirmo',
  'confirmado',
  'si confirmo',
  'dale',
  'listo',
  'ok',
  'okay',
  'de una',
  'perfecto',
  'si voy',
  'voy',
  'alli estare',
  'ahi estare',
  'si asistire',
  'asistire',
  'si alli estare',
  'si ahi estare',
])
const NO = new Set([
  'no',
  'nop',
  'no puedo',
  'no podre',
  'no podre ir',
  'no voy',
  'no asistire',
  'no puedo ir',
  'no voy a poder',
  'no podre asistir',
  'cancela',
  'cancelar',
  'cancelo',
  'cancelala',
  'no gracias',
])

/** Botón de la plantilla o texto corto inequívoco. `null` = que lo resuelva la IA. */
export function parseAttendanceReply(
  payload: string | null | undefined,
  text: string,
): { response: AttendanceResponse; appointmentId: string | null } | null {
  const m = /^appt_(confirm|decline):([0-9a-f-]{36})$/i.exec(payload?.trim() ?? '')
  if (m) return { response: m[1] === 'confirm' ? 'yes' : 'no', appointmentId: m[2] ?? null }
  // Pulgar arriba solo (al normalizar se pierden los emojis).
  if (/^\s*👍+\s*$/u.test(text)) return { response: 'yes', appointmentId: null }
  const words = normalize(text)
  if (!words || words.split(' ').length > 4) return null
  if (YES.has(words)) return { response: 'yes', appointmentId: null }
  if (NO.has(words)) return { response: 'no', appointmentId: null }
  return null
}

const ACTIVE: AppointmentStatus[] = ['scheduled', 'confirmed', 'pending_approval']

const RECORDED = {
  yes: 'confirmed',
  no: 'declined',
  reschedule: 'reschedule_requested',
} as const satisfies Record<AttendanceResponse, string>

/** Cita con confirmación PENDIENTE del lead pedida hace menos de `withinHours` (la más próxima). */
export async function pendingConfirmation(
  tx: Tx,
  leadId: string,
  now: Date,
  withinHours = ATTENDANCE_TEXT_WINDOW_HOURS,
): Promise<string | null> {
  const [row] = await tx
    .select({ id: appointments.id })
    .from(appointments)
    .where(
      and(
        eq(appointments.leadId, leadId),
        eq(appointments.clientConfirmation, 'pending'),
        inArray(appointments.status, ACTIVE),
        gt(appointments.scheduledAt, now),
        gt(appointments.confirmationRequestedAt, new Date(now.getTime() - withinHours * 3600_000)),
      ),
    )
    .orderBy(desc(appointments.confirmationRequestedAt))
    .limit(1)
  return row?.id ?? null
}

export type AttendanceResult =
  | {
      kind: 'recorded'
      appointmentId: string
      recorded: 'confirmed' | 'declined' | 'reschedule_requested'
      status: AppointmentStatus
      already: boolean
      offerRebook: boolean
    }
  | { kind: 'not_found' }
  | { kind: 'invalid_state'; status: string }

export interface AttendanceInput {
  tenantId: string
  appointmentId: string
  /** El lead del turno o del mensaje: una cita de otro lead es "inexistente". */
  leadId: string
  response: AttendanceResponse
  via: 'button' | 'text' | 'assistant'
  note?: string | null
  now: Date
}

/** Registra la respuesta (idempotente: repetir la misma respuesta no hace nada). */
export async function recordAttendance(tx: Tx, input: AttendanceInput): Promise<AttendanceResult> {
  const [appt] = await tx
    .select()
    .from(appointments)
    .where(eq(appointments.id, input.appointmentId))
    .for('update')
  if (!appt || appt.tenantId !== input.tenantId || appt.leadId !== input.leadId) {
    return { kind: 'not_found' }
  }
  const { scheduling, reminders } = (await readPublishedAssistantConfig(tx, input.tenantId)).config
    .nodes
  const offerRebook = scheduling.offer_rebook_on_cancel
  const cancel = input.response === 'no' && reminders.decline_cancels
  const recorded = RECORDED[input.response]
  if (appt.clientConfirmation === recorded) {
    return {
      kind: 'recorded',
      appointmentId: appt.id,
      recorded,
      status: appt.status as AppointmentStatus,
      already: true,
      offerRebook,
    }
  }
  if (!(ACTIVE as string[]).includes(appt.status)) {
    return { kind: 'invalid_state', status: appt.status }
  }
  const via = { button: 'botón', text: 'mensaje', assistant: 'conversación' }[input.via]
  const line = {
    yes: `El cliente confirmó su asistencia (${via})`,
    no: `El cliente respondió que NO podrá asistir (${via})${input.note ? `: ${input.note}` : ''}`,
    reschedule: `El cliente pidió REPROGRAMAR la visita (${via}): el Empleado IA le ofrece otros horarios`,
  }[input.response]
  const [row] = await tx
    .update(appointments)
    .set({
      clientConfirmation: recorded,
      clientConfirmationAt: input.now,
      notes: sql`concat_ws(E'\n', nullif(${appointments.notes}, ''), ${line}::text)`,
      ...(cancel
        ? {
            status: 'cancelled',
            approvalToken: null,
            ...cancellationFields(appt.scheduledAt, input.now, 'client', 0, { neverLate: true }),
          }
        : {}),
    })
    .where(eq(appointments.id, appt.id))
    .returning()
  if (!row) return { kind: 'not_found' }
  if (cancel) {
    await emitDomainEvent(tx, input.tenantId, 'appointment.cancelled', {
      appointmentId: appt.id,
      by: 'client',
      reason: 'El cliente respondió que no podrá asistir',
      declinedReminder: true,
    })
  } else if (input.response !== 'yes') {
    await emitDomainEvent(tx, input.tenantId, 'appointment.client_declined', {
      appointmentId: appt.id,
      note: input.note ?? null,
      ...(input.response === 'reschedule' ? { reschedule: true } : {}),
    })
  } else {
    // el equipo se entera de que el cliente sí asistirá (grupo / asesor, tema «citas»).
    await emitDomainEvent(tx, input.tenantId, 'appointment.client_confirmed', {
      appointmentId: appt.id,
    })
  }
  await publishEvent(tx, input.tenantId, 'appointment.updated', {
    id: row.id,
    scheduledAt: row.scheduledAt.toISOString(),
    status: row.status as AppointmentStatus,
  })
  return {
    kind: 'recorded',
    appointmentId: row.id,
    recorded,
    status: row.status as AppointmentStatus,
    already: false,
    offerRebook,
  }
}
