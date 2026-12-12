import { timestamp } from 'drizzle-orm/pg-core'

/*
 * Columnas de SPAM de `leads` (migración 0494), aparte por tamaño de `leads.ts`.
 *  - `spam_at`: el Empleado IA lo marcó como spam (promoción, estafa, phishing, difusión…): no se
 *    le responde y no cuenta en las métricas de clientes (`VERIFIED_LEAD_SQL`). NULL = no es spam.
 *    El motivo y quién lo marcó van en `conversations.context.spam` (`messaging/spam`).
 *  - `spam_cleared_at`: una persona dijo «No es spam»: el detector ya no lo vuelve a marcar solo.
 */
export const leadSpamColumns = {
  spamAt: timestamp('spam_at', { withTimezone: true }),
  spamClearedAt: timestamp('spam_cleared_at', { withTimezone: true }),
}
