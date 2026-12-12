import { sql } from 'drizzle-orm'
import type { AppDeps } from '../../context'

/*
 * RETENCIÓN del copiloto, dentro de la limpieza diaria (`jobs/index.ts`, trabajo `cleanup`).
 *
 * (pedido del dueño): el historial del copiloto es un REGISTRO DE AUDITORÍA. Los pedidos,
 * respuestas y propuestas de personas autorizadas se CONSERVAN (antes, 90 días). Solo se
 * purgan, a los 30 días (Ley 1581, minimización):
 *   - los intentos de quien NO está autorizado (celular o LID y nombre de WhatsApp de
 *     desconocidos, sin texto) y los fallos de código (`reason` unknown_sender / pairing_failed);
 *   - los códigos de vinculación usados, invalidados o vencidos.
 * Ningún rol de la aplicación tiene DELETE sobre `copilot_messages` ni `copilot_actions`
 * (migración 0486): la purga la hace `public.copilot_purge_retention`, una función SECURITY
 * DEFINER del dueño con esos filtros FIJOS dentro (no puede borrar otra cosa).
 */

export const COPILOT_RETENTION_DAYS = {
  attempts: 30,
  codes: 30,
} as const

export async function purgeCopilotData(deps: Pick<AppDeps, 'data'>, now = new Date()) {
  const rows = await deps.data.withSystem((tx) =>
    tx.execute<{ attempts: number; codes: number } & Record<string, unknown>>(
      sql`select attempts, codes from public.copilot_purge_retention(${now.toISOString()}::timestamptz)`,
    ),
  )
  const [r] = [...rows]
  return { attempts: Number(r?.attempts ?? 0), codes: Number(r?.codes ?? 0) }
}
