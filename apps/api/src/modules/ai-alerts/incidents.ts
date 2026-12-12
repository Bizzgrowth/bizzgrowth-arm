import { sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { tenants } from '../../db/schema'
import { safeTimezone } from '../appointments/rules'
import type { AiFailure } from './classify'
import { type AlertDeps, alertWindowMinutes, deliverAlert } from './deliver'
import { failureMessage, inboxLink, recoveryMessage } from './messages'

/*
 * DEDUPLICACIÓN de los avisos de la IA en `ai_failure_incidents`, por inmobiliaria y
 * tipo de falla:
 *  - cada mensaje sin responder suma `pending`; si no se avisó en la ventana (`windowMinutes`,
 *    editable en la consola; 15 por defecto) se avisa YA con lo acumulado y se reinicia;
 *  - lo que llega dentro de la ventana lo avisa el job de cada minuto al cumplirse
 *    (`flushDueAlerts`), con el conteo y el rango de horas;
 *  - cuando la IA vuelve a responder se borra la falla y, si hubo aviso, se avisa la recuperación.
 * El «reclamo» del aviso es un UPDATE condicionado (dos réplicas no avisan dos veces).
 */

interface Claimed {
  tenant_id: string
  kind: string
  pending: number
  window_start: Date
  reason: string
}

async function claim(tx: Tx, atDate: Date, minutes: number, where: ReturnType<typeof sql>) {
  // Fechas como texto ISO: el SQL crudo no serializa `Date`.
  const at = atDate.toISOString()
  const rows = await tx.execute<Claimed & Record<string, unknown>>(sql`
    UPDATE public.ai_failure_incidents i
       SET pending = 0, last_alert_at = ${at}::timestamptz, window_start = ${at}::timestamptz
      FROM (SELECT tenant_id, kind, pending AS p, window_start AS ws
              FROM public.ai_failure_incidents
             WHERE ${where}
               AND pending > 0
               AND (last_alert_at IS NULL OR last_alert_at <= ${at}::timestamptz - make_interval(mins => ${minutes}::int))
             FOR UPDATE SKIP LOCKED) o
     WHERE i.tenant_id = o.tenant_id AND i.kind = o.kind
     RETURNING i.tenant_id, i.kind, o.p AS pending, o.ws AS window_start, i.reason`)
  return [...rows].map((r) => ({ ...r, window_start: new Date(r.window_start) }))
}

async function tenantInfo(deps: AlertDeps, tenantId: string) {
  const [t] = await deps.data.withSystem(
    (tx) =>
      tx
        .select({ name: tenants.name, settings: tenants.settings })
        .from(tenants)
        .where(sql`${tenants.id} = ${tenantId}`),
    { readOnly: true },
  )
  const tz = (t?.settings as { timezone?: unknown } | null)?.timezone
  return { name: t?.name ?? 'la inmobiliaria', timezone: safeTimezone(tz) }
}

async function send(deps: AlertDeps, c: Claimed, at: Date) {
  const info = await tenantInfo(deps, c.tenant_id)
  await deliverAlert(
    deps,
    c.tenant_id,
    failureMessage({
      tenantName: info.name,
      timezone: info.timezone,
      count: Number(c.pending),
      from: c.window_start,
      to: at,
      reason: c.reason,
      link: inboxLink(deps.env.PUBLIC_APP_URL),
    }),
    'failure',
  )
}

/** Un mensaje del cliente quedó sin respuesta por la IA. Nunca lanza. */
export async function reportAiFailure(
  deps: AlertDeps,
  e: { tenantId: string; failure: AiFailure; at: Date },
): Promise<void> {
  try {
    const minutes = await alertWindowMinutes(deps)
    const iso = e.at.toISOString()
    const claimed = await deps.data.withSystem(async (tx) => {
      await tx.execute(sql`
        INSERT INTO public.ai_failure_incidents
               (tenant_id, kind, reason, opened_at, window_start, last_failure_at, pending, total)
        VALUES (${e.tenantId}::uuid, ${e.failure.kind}, ${e.failure.reason}, ${iso}::timestamptz,
                ${iso}::timestamptz, ${iso}::timestamptz, 1, 1)
        ON CONFLICT (tenant_id, kind) DO UPDATE
           SET pending = ai_failure_incidents.pending + 1,
               total = ai_failure_incidents.total + 1,
               reason = EXCLUDED.reason,
               last_failure_at = EXCLUDED.last_failure_at`)
      return claim(
        tx,
        e.at,
        minutes,
        sql`tenant_id = ${e.tenantId}::uuid AND kind = ${e.failure.kind}`,
      )
    })
    for (const c of claimed) await send(deps, c, e.at)
  } catch (err) {
    deps.logger.warn(
      { err: err instanceof Error ? err.message : String(err), tenantId: e.tenantId },
      'no se pudo registrar la falla de la IA',
    )
  }
}

/** Job de cada minuto: avisa lo acumulado de las fallas cuya ventana ya se cumplió. */
export async function flushDueAlerts(deps: AlertDeps, at: Date): Promise<number> {
  const minutes = await alertWindowMinutes(deps)
  const claimed = await deps.data.withSystem((tx) => claim(tx, at, minutes, sql`true`))
  for (const c of claimed) await send(deps, c, at)
  return claimed.length
}

/** La IA respondió: cierra las fallas abiertas y, si se había avisado, avisa la recuperación. */
export async function reportAiRecovery(
  deps: AlertDeps,
  e: { tenantId: string; tenantName: string; timezone: string; at: Date },
): Promise<void> {
  try {
    const closed = await deps.data.withSystem((tx) =>
      tx.execute<
        { total: number; opened_at: Date; alerted: boolean } & Record<string, unknown>
      >(sql`
        DELETE FROM public.ai_failure_incidents WHERE tenant_id = ${e.tenantId}::uuid
        RETURNING total, opened_at, (last_alert_at IS NOT NULL) AS alerted`),
    )
    const rows = [...closed]
    if (!rows.some((r) => r.alerted)) return
    const since = rows.reduce(
      (min, r) => Math.min(min, new Date(r.opened_at).getTime()),
      Number.POSITIVE_INFINITY,
    )
    await deliverAlert(
      deps,
      e.tenantId,
      recoveryMessage({
        tenantName: e.tenantName,
        timezone: e.timezone,
        total: rows.reduce((n, r) => n + Number(r.total), 0),
        since: new Date(since),
        at: e.at,
        link: inboxLink(deps.env.PUBLIC_APP_URL),
      }),
      'recovery',
    )
  } catch (err) {
    deps.logger.warn(
      { err: err instanceof Error ? err.message : String(err), tenantId: e.tenantId },
      'no se pudo cerrar la falla de la IA',
    )
  }
}
