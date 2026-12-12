import {
  AUTOMATION_TYPES,
  type Automation,
  type AutomationType,
  type AutomationUpdateInput,
  automationConfigSchemas,
  DEFAULT_AUTOMATIONS,
  PANEL_AUTOMATION_TYPES,
} from '@inmobiliaria/contracts'
import type { AppDeps } from '../../context'
import { audit, shallowDiff } from '../../lib/audit'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { zodIssues } from '../../middleware/validate'
import { isRecord } from '../settings/mappers'
import * as repo from './repo'

/*
 * Automatizaciones (`/v1/automations`). GET devuelve las del panel (`PANEL_AUTOMATION_TYPES`;
 * `reminders` se retiró, la manda el nodo Recordatorios; `followup` también) y crea las filas que falten con
 * sus valores por defecto. PATCH (admin, `automations:manage`) fusiona el `config`
 * parcial con lo guardado y lo valida contra el esquema de su tipo (v1 aceptaba NaN o 0).
 */

type Deps = Pick<AppDeps, 'data'>

/** Config guardada → config válida del tipo (claves inválidas o ausentes = default). */
function readConfig(type: AutomationType, raw: unknown): Record<string, unknown> {
  const defaults = DEFAULT_AUTOMATIONS[type].config as Record<string, unknown>
  const merged = { ...defaults, ...(isRecord(raw) ? raw : {}) }
  const parsed = automationConfigSchemas[type].safeParse(merged)
  return parsed.success ? (parsed.data as Record<string, unknown>) : { ...defaults }
}

const toAutomation = (r: repo.AutomationRow): Automation => {
  const type = r.type as AutomationType
  return {
    id: r.id,
    // Solo llegan aquí las del panel (`reminders` se filtra antes: ).
    type: type as Automation['type'],
    enabled: r.enabled,
    config: readConfig(type, r.config),
    updatedAt: r.updatedAt.toISOString(),
  }
}

const order = (a: Automation, b: Automation) =>
  AUTOMATION_TYPES.indexOf(a.type) - AUTOMATION_TYPES.indexOf(b.type)

export async function listAutomations(deps: Deps, scope: Scope): Promise<{ items: Automation[] }> {
  let rows = await scope.db.read((tx) => repo.list(tx))
  const present = new Set(rows.map((r) => r.type))
  const missing = AUTOMATION_TYPES.filter((t) => !present.has(t))
  if (missing.length) {
    // Escritura de sistema acotada al tenant de la sesión: cualquier rol ve todas.
    await deps.data.withSystem((tx) =>
      repo.insertMissing(
        tx,
        scope.auth.tenant.id,
        missing.map((type) => ({
          type,
          enabled: DEFAULT_AUTOMATIONS[type].enabled,
          config: DEFAULT_AUTOMATIONS[type].config as Record<string, unknown>,
        })),
      ),
    )
    rows = await scope.db.read((tx) => repo.list(tx))
  }
  return {
    items: rows
      .filter((r) => (PANEL_AUTOMATION_TYPES as readonly string[]).includes(r.type))
      .map(toAutomation)
      .sort(order),
  }
}

export async function updateAutomation(
  scope: Scope,
  type: AutomationType,
  input: AutomationUpdateInput,
): Promise<Automation> {
  const defaults = DEFAULT_AUTOMATIONS[type]
  if (input.config) {
    const allowed = new Set(Object.keys(defaults.config))
    const unknown = Object.keys(input.config).filter((k) => !allowed.has(k))
    if (unknown.length) {
      throw errors.validation(
        'Configuración no válida para esta automatización',
        unknown.map((k) => ({ path: ['config', k], message: 'Campo no permitido' })),
      )
    }
  }
  return scope.db.run(async (tx) => {
    const before = await repo.findByType(tx, type, true)
    const currentConfig = readConfig(type, before?.config)
    const enabled = input.enabled ?? before?.enabled ?? defaults.enabled
    let config = currentConfig
    if (input.config) {
      const parsed = automationConfigSchemas[type].safeParse({ ...currentConfig, ...input.config })
      if (!parsed.success) {
        throw errors.validation(
          'Configuración no válida',
          zodIssues(parsed.error).map((i) => ({ ...i, path: ['config', ...i.path] })),
        )
      }
      config = parsed.data as Record<string, unknown>
    }
    const row = await repo.upsert(tx, scope.auth.tenant.id, type, { enabled, config })
    await audit(tx, scope, {
      action: 'automation.updated',
      entity: 'automation',
      entityId: row.id,
      diff: {
        type,
        ...shallowDiff(
          { enabled: before?.enabled ?? defaults.enabled, ...currentConfig },
          { enabled, ...config },
        ),
      },
    })
    return toAutomation(row)
  })
}
