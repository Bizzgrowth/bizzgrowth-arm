import { and, eq, gte, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { copilotVoiceCalls, type copilotVoiceSettings } from '../../db/schema'

/*
 * MINUTOS DEL MES de las llamadas al copiloto (zona horaria de la inmobiliaria). Cuenta
 * TODAS las llamadas (también las rechazadas: ElevenLabs cobra cada conversación, aunque sea de 5 s).
 * Una llamada sin cerrar (aún no llegó el webhook post-llamada) cuenta lo que lleva, con el tope
 * por llamada: así dos llamadas a la vez no se saltan el tope del mes.
 */

export type VoiceSettingsRow = typeof copilotVoiceSettings.$inferSelect
export type VoiceCallRow = typeof copilotVoiceCalls.$inferSelect

export interface VoiceUsage {
  month: string
  usedSeconds: number
  calls: number
}

const monthStart = (now: Date, timezone: string) =>
  sql`(date_trunc('month', ${now.toISOString()}::timestamptz at time zone ${timezone}) at time zone ${timezone})`

export async function monthUsage(
  tx: Tx,
  a: { tenantId: string; timezone: string; now: Date; maxCallMinutes: number },
): Promise<VoiceUsage> {
  const [row] = await tx
    .select({
      month: sql<string>`to_char(${a.now.toISOString()}::timestamptz at time zone ${a.timezone}, 'YYYY-MM')`,
      used: sql<number>`coalesce(sum(coalesce(${copilotVoiceCalls.durationSecs},
        case when ${copilotVoiceCalls.endedAt} is null then least(
          greatest(extract(epoch from (${a.now.toISOString()}::timestamptz - ${copilotVoiceCalls.startedAt})), 0),
          ${a.maxCallMinutes * 60}) else extract(epoch from (${copilotVoiceCalls.endedAt} - ${copilotVoiceCalls.startedAt})) end)), 0)::int`,
      calls: sql<number>`count(*)::int`,
    })
    .from(copilotVoiceCalls)
    .where(
      and(
        eq(copilotVoiceCalls.tenantId, a.tenantId),
        gte(copilotVoiceCalls.startedAt, monthStart(a.now, a.timezone)),
      ),
    )
  return { month: row?.month ?? '', usedSeconds: row?.used ?? 0, calls: row?.calls ?? 0 }
}

/** Segundos que quedan del mes (nunca negativo). */
export const remainingSeconds = (settings: VoiceSettingsRow, usage: VoiceUsage) =>
  Math.max(0, settings.monthlyMinutes * 60 - usage.usedSeconds)

/** «quedan 12 minutos», «queda 1 minuto», «queda menos de un minuto». */
export function leftText(seconds: number): string {
  const m = Math.floor(seconds / 60)
  return m > 1 ? `quedan ${m} minutos` : m === 1 ? 'queda 1 minuto' : 'queda menos de un minuto'
}

/** «12 minutos», «1 minuto», «menos de un minuto». */
export function minutesText(seconds: number): string {
  const m = Math.floor(seconds / 60)
  if (m <= 0) return 'menos de un minuto'
  return m === 1 ? '1 minuto' : `${m} minutos`
}

/** «3 min 20 s» para el resumen por WhatsApp. */
export function durationText(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = Math.round(seconds % 60)
  return m ? (s ? `${m} min ${s} s` : `${m} min`) : `${s} s`
}
