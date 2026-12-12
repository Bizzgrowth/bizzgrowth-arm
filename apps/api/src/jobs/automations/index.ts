/*
 * Automatizaciones programadas (pg-boss cron). Cada una respeta `tenant_automations`
 * (enabled + config) y es idempotente: reclama filas con UPDATE condicional antes de enviar,
 * así dos workers simultáneos no duplican mensajes.
 *
 * Fachada: `maintenance.ts` (cola de reintentos y limpieza), `appointments.ts` (aprobaciones
 * vencidas), `reminders.ts` (recordatorios 24 h / 1 h con Ley 2300 y SÍ/NO),
 * `visit-outcome.ts` (pregunta de no-show al asesor) y `conversations.ts` (auto-despausa, sin
 * respuesta y abandonadas). `cold-followup.ts` (seguimiento único de clientes fríos)
 * y `visit-survey.ts` (encuesta después de la visita), apagadas por defecto.
 */

export { expirePendingApprovals } from './appointments'
export { sendColdFollowups } from './cold-followup'
export { autoDespause, closeStaleConversations, escalateUnanswered } from './conversations'
export { maintenanceCleanup, retryPendingMessages, STRIPE_DEDUP_MIN_HOURS } from './maintenance'
export { sendReminders } from './reminders'
export { watchUnansweredTurns } from './reply-watchdog'
export type { JobDeps } from './shared'
export { alertUnconfirmed } from './unconfirmed'
export { askVisitOutcome } from './visit-outcome'
export { sendVisitSurveys } from './visit-survey'
