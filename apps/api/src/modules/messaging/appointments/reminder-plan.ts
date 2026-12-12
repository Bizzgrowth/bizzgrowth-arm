import type { AssistantNodes } from '@inmobiliaria/contracts'
import {
  type ContactHoursOptions,
  earliestAllowed,
  latestAllowed,
  withinContactHours,
} from '../contact-hours'

/*
 * CUÁNDO sale cada recordatorio de una cita (ASISTENTE-CONFIGURABLE.md §8) — puro.
 * Las horas las pone el nodo «Recordatorios y confirmación» publicado:
 *
 *  - PRIMERO (N = `first_reminder_hours`, 24; APAGADO por defecto; lleva el SÍ/NO): en el ÚLTIMO momento
 *    permitido por la Ley 2300 que no pase de T − N, buscando hacia atrás hasta T − N − 48 h
 *    ("tu visita del lunes 8:00" sale el sábado antes de las 15:00). NO sale si quedaría a menos
 *    de `min_gap_hours` (8) de agendar (`too_close`: la cita de mañana pedida hoy a las 5:38 ya
 *    no recibe un recordatorio dos horas después de hablar con el Empleado IA), si quedaría a
 *    menos de ese margen del final (`overlap`) o si no cabe en la franja (`outside_hours`).
 *  - FINAL (M = `final_reminder_hours`, 1 por defecto): el último momento permitido en
 *    [T − M − 30 min, T − M] y, si no hay, el PRIMERO permitido en [T − M, T − 30 min] (visita a
 *    las 8:00 con M = 2 → 7:00, apenas abre la franja); si tampoco, no sale (`outside_hours`): un
 *    recordatorio «1 h antes» NUNCA se adelanta a la noche anterior (§24). Nunca sale antes
 *    de `final_min_gap_minutes` (60) después de agendar: si así no cabe antes de T − 30 min, no
 *    sale (`too_close`: agendada a las 7:30 para las 8:00 → sin recordatorio).
 *  - Confirmación SÍ/NO: va en el primero; si el primero no sale, en el final.
 *  - Margen del job (corre cada 5 min): sale desde `EARLY` antes del momento calculado (dos
 *    corridas de margen;  el de 24 h podía salir hasta 1 h antes y el plan que se le
 *    dice al cliente no habría sido cierto), nunca antes de la ventana ni después de su tope, y
 *    siempre dentro de la franja.
 * El mismo plan lo ven el Empleado IA al agendar (bot-gateway) y el panel (detalle de la cita).
 */

const MIN = 60_000
const HOUR = 60 * MIN

export type RemindersNode = AssistantNodes['reminders']
export type ReminderKind = 'first' | 'final'
/** Por qué un recordatorio no sale. */
export type ReminderSkip = 'off' | 'too_close' | 'overlap' | 'outside_hours'

export interface ReminderPlan {
  /** Momento objetivo (null = no sale). */
  sendAt: Date | null
  /** Desde cuándo puede salir (margen del job) y hasta cuándo (después, ya no tiene sentido). */
  notBefore: Date | null
  deadline: Date
}

export interface PlannedReminder {
  plan: ReminderPlan | null
  /** null = sale en `plan.sendAt`. */
  skip: ReminderSkip | null
}

export interface ReminderSchedule {
  first: PlannedReminder
  final: PlannedReminder
  /** En cuál va la pregunta SÍ/NO (null = en ninguno). */
  confirmation: ReminderKind | null
}

const EARLY = 10 * MIN
/** Nunca a menos de esto de la visita (ni aunque el job se haya atrasado). */
const FINAL_LAST_CALL = 30 * MIN
/** Cuánto hacia atrás se busca un momento permitido para el primero (fines de semana, festivos). */
const FIRST_LOOKBACK = 48 * HOUR

const OFF: PlannedReminder = { plan: null, skip: 'off' }

export function planFirst(
  at: Date,
  bookedAt: Date,
  node: RemindersNode,
  opts: ContactHoursOptions,
): PlannedReminder {
  const t = at.getTime()
  const gap = node.min_gap_hours * HOUR
  const nominal = t - node.first_reminder_hours * HOUR
  const earliest = bookedAt.getTime() + gap
  const deadline = new Date(t - node.final_reminder_hours * HOUR - gap)
  if (earliest > nominal) {
    return { plan: { sendAt: null, notBefore: null, deadline }, skip: 'too_close' }
  }
  const floor = Math.max(nominal - FIRST_LOOKBACK, earliest)
  const sendAt = latestAllowed(new Date(floor), new Date(nominal), opts)
  if (!sendAt) return { plan: { sendAt, notBefore: null, deadline }, skip: 'outside_hours' }
  const plan = {
    sendAt,
    notBefore: new Date(Math.max(floor, sendAt.getTime() - EARLY)),
    deadline,
  }
  return { plan, skip: sendAt.getTime() > deadline.getTime() ? 'overlap' : null }
}

export function planFinal(
  at: Date,
  bookedAt: Date,
  node: RemindersNode,
  opts: ContactHoursOptions,
): PlannedReminder {
  const t = at.getTime()
  const nominal = t - node.final_reminder_hours * HOUR
  const deadline = new Date(t - FINAL_LAST_CALL)
  const floor = Math.max(nominal - 30 * MIN, bookedAt.getTime() + node.final_min_gap_minutes * MIN)
  if (floor > deadline.getTime()) {
    // Agendada muy cerca de la visita: el cliente acaba de recibir todo en el chat.
    return { plan: { sendAt: null, notBefore: null, deadline }, skip: 'too_close' }
  }
  const before = floor <= nominal ? latestAllowed(new Date(floor), new Date(nominal), opts) : null
  const sendAt = before ?? earliestAllowed(new Date(Math.max(floor, nominal)), deadline, opts)
  const plan = {
    sendAt,
    notBefore: sendAt ? new Date(Math.max(floor, sendAt.getTime() - EARLY)) : null,
    deadline,
  }
  return { plan, skip: sendAt ? null : 'outside_hours' }
}

/** Plan completo de una cita (ambos recordatorios y dónde va el SÍ/NO). */
export function reminderSchedule(
  at: Date,
  bookedAt: Date,
  node: RemindersNode,
  opts: ContactHoursOptions,
): ReminderSchedule {
  if (!node.enabled) return { first: OFF, final: OFF, confirmation: null }
  const first = node.first_reminder ? planFirst(at, bookedAt, node, opts) : OFF
  const final = node.final_reminder ? planFinal(at, bookedAt, node, opts) : OFF
  const confirmation: ReminderKind | null = !node.ask_confirmation
    ? null
    : first.skip === null
      ? 'first'
      : final.skip === null
        ? 'final'
        : null
  return { first, final, confirmation }
}

export type ReminderDecision = 'send' | 'wait' | 'skip'

/** ¿Qué hacer AHORA con un recordatorio aún no enviado? */
export function reminderDecision(
  plan: ReminderPlan,
  now: Date,
  opts: ContactHoursOptions,
): ReminderDecision {
  if (!plan.sendAt || !plan.notBefore || now.getTime() > plan.deadline.getTime()) return 'skip'
  if (now.getTime() < plan.notBefore.getTime()) return 'wait'
  // Dentro del margen pero fuera de franja (p. ej. el job llegó a las 15:00 del sábado): se
  // intenta en la siguiente corrida mientras quede ventana; pasado el momento objetivo, se omite.
  if (!withinContactHours(now, opts)) {
    return now.getTime() > plan.sendAt.getTime() ? 'skip' : 'wait'
  }
  return 'send'
}
