import type { TeamReportSettings } from '@inmobiliaria/contracts'
import type { AppDeps } from '../../context'
import { tenantTimezone } from '../appointments/repo'
import { safeTimezone } from '../appointments/rules'
import { botCtx, logStep } from '../messaging/store'
import { queryDailyData } from './daily-data'
import { buildDailyText } from './daily-text'
import { claimDaily, deliverToTargets, recordResult, selectedTargets } from './delivery'
import { queryDemand } from './demand'
import { tenantsWith } from './enabled-tenants'
import { dailyDue } from './schedule'

/*
 * Resumen diario al equipo. `buildDaily` arma el texto con los datos reales (también la
 * vista previa del panel); `sendDueDailySummaries` (trabajo `team-reports`, cada 5 min) lo envía a
 * los destinos elegidos de cada inmobiliaria que lo tenga encendido, el día y la hora configurados
 * en SU zona horaria, una sola vez por día local (reclamo atómico). Sin IA: consultas + plantilla.
 */

type Deps = Pick<AppDeps, 'data' | 'email' | 'integrations' | 'logger' | 'cipher' | 'env'>

const DEMAND_DAYS = 7

export async function buildDaily(
  deps: Pick<AppDeps, 'data' | 'env'>,
  tenantId: string,
  settings: TeamReportSettings,
  now: Date,
  opts: { includeDemand: boolean },
): Promise<string | null> {
  const data = await deps.data.withTenant(
    botCtx(tenantId),
    async (tx) => {
      const timeZone = safeTimezone(await tenantTimezone(tx, tenantId))
      const base = await queryDailyData(tx, {
        timeZone,
        now,
        panelUrl: `${deps.env.PUBLIC_APP_URL.replace(/\/+$/, '')}/dashboard`,
      })
      const demand = opts.includeDemand
        ? (
            await queryDemand(tx, {
              now,
              days: DEMAND_DAYS,
              fewResultsMax: settings.demand.fewResultsMax,
              limit: 5,
            })
          ).groups
        : null
      return { ...base, demand }
    },
    { readOnly: true },
  )
  return buildDailyText(data, { sendWhenEmpty: settings.daily.sendWhenEmpty })
}

/** Envía los resúmenes que tocan ahora. Devuelve cuántos salieron a al menos un destino. */
export async function sendDueDailySummaries(deps: Deps, now: Date): Promise<number> {
  let sent = 0
  for (const t of await tenantsWith(deps, 'daily')) {
    const due = dailyDue(t.settings.daily, now, t.timeZone)
    if (!due) continue
    try {
      const targets = await selectedTargets(deps, t.tenantId, t.settings.daily.targetIds)
      // Sin destinos activos no se reclama: si los vuelven a activar dentro de la ventana, sale.
      if (!targets.length) continue
      if (!(await claimDaily(deps, t.tenantId, due.dateKey))) continue
      const d = t.settings.daily
      const text = await buildDaily(deps, t.tenantId, t.settings, now, {
        includeDemand: d.includeDemand && due.weekday === d.demandWeekday,
      })
      if (text === null) {
        await recordResult(deps, t.tenantId, 'daily', due.dateKey, { skipped: 'empty' })
        continue
      }
      const counts = await deliverToTargets(deps, t.tenantId, targets, {
        text,
        subject: 'Resumen del día del equipo',
      })
      await recordResult(deps, t.tenantId, 'daily', due.dateKey, { ...counts })
      await logStep(deps, {
        tenantId: t.tenantId,
        step: 'team_report',
        status: counts.sent > 0 ? 'ok' : 'error',
        details: { kind: 'daily', targets: targets.length, ...counts },
      })
      if (counts.sent > 0) sent++
    } catch (err) {
      deps.logger.error({ err, tenantId: t.tenantId }, 'resumen diario al equipo: falló')
    }
  }
  return sent
}
