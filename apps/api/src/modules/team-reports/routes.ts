import {
  demandReportQuerySchema,
  ok,
  type TeamReportPreview,
  type TeamReportSettings,
  teamReportPreviewInputSchema,
  teamReportSettingsInputSchema,
  teamReportSettingsSchema,
} from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import type { AppDeps, AppEnv } from '../../context'
import { type Scope, scopeOf } from '../../lib/scope'
import { validate } from '../../middleware/validate'
import { buildDaily } from './daily'
import { demandReport } from './demand'
import { hotLeadText } from './hot-lead-text'
import { getTeamReports, readSettings, updateTeamReports } from './settings'

/*
 * `/v1/team-reports/*`. Permisos en `route-policies.ts`: configuración y vista
 * previa = `settings:manage` (solo el admin); demanda = `dashboard:read` (agregado, sin datos
 * personales). Todo con la RLS de la sesión: nunca se ve otra inmobiliaria.
 */

/** Ejemplo de la alerta de cliente caliente con datos FICTICIOS (la vista previa no expone a nadie). */
function hotLeadExample(s: TeamReportSettings): string {
  return hotLeadText({
    name: 'Laura Gómez (ejemplo)',
    signals: ['visit', 'financing', 'returning'],
    activity: { visit: true, financing: true, activeDays: s.hotLead.returnDays, properties: 2 },
    windowDays: s.hotLead.windowDays,
    wants: 'apartamento en venta, 3+ hab., Chía, hasta $350 M',
    phone: null,
    chatUrl: null,
    unassigned: false,
  })
}

async function preview(
  deps: AppDeps,
  scope: Scope,
  draft: TeamReportSettings | undefined,
): Promise<TeamReportPreview> {
  const tenantId = scope.auth.tenant.id
  const settings = draft ?? (await scope.db.read((tx) => readSettings(tx, tenantId)))
  const daily = await buildDaily(deps, tenantId, settings, deps.integrations.clock.now(), {
    includeDemand: settings.daily.includeDemand,
  })
  return { daily, hotLead: hotLeadExample(settings) }
}

export function teamReportsRoutes(deps: AppDeps) {
  const r = new Hono<AppEnv>()
  r.get('/settings', async (c) => c.json(ok(await getTeamReports(scopeOf(c)))))
  r.put('/settings', validate('json', teamReportSettingsInputSchema), async (c) =>
    c.json(ok(await updateTeamReports(scopeOf(c), c.req.valid('json')))),
  )
  r.post('/preview', validate('json', teamReportPreviewInputSchema), async (c) => {
    const body = c.req.valid('json')
    const draft = body.settings ? teamReportSettingsSchema.parse(body.settings) : undefined
    return c.json(ok(await preview(deps, scopeOf(c), draft)))
  })
  r.get('/demand', validate('query', demandReportQuerySchema), async (c) =>
    c.json(
      ok(await demandReport(scopeOf(c), c.req.valid('query').days, deps.integrations.clock.now())),
    ),
  )
  return r
}
