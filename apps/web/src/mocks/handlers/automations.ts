import {
  type Automation,
  automationConfigSchemas,
  automationTypeSchema,
  automationUpdateSchema,
  DEFAULT_AUTOMATIONS,
  PANEL_AUTOMATION_TYPES,
} from '@inmobiliaria/contracts'
import { delay, type HttpHandler, http } from 'msw'
import { apiError, daysAgo, json, requireAdmin, v1 } from './shared-b'

const IDS = [
  'c1a2b3c4-1111-4a1b-8c1d-000000000a01',
  'c1a2b3c4-2222-4a1b-8c1d-000000000a02',
  'c1a2b3c4-3333-4a1b-8c1d-000000000a03',
  'c1a2b3c4-4444-4a1b-8c1d-000000000a04',
  'c1a2b3c4-5555-4a1b-8c1d-000000000a05',
  'c1a2b3c4-6666-4a1b-8c1d-000000000a06',
]

const automations: Automation[] = PANEL_AUTOMATION_TYPES.map((type, i) => ({
  id: IDS[i] ?? crypto.randomUUID(),
  type,
  enabled: DEFAULT_AUTOMATIONS[type].enabled,
  config: { ...DEFAULT_AUTOMATIONS[type].config },
  updatedAt: daysAgo(14 - i),
}))

export const automationsHandlers: HttpHandler[] = [
  http.get(v1('/automations'), async () => {
    await delay(240)
    return json({ items: automations })
  }),

  http.patch(v1('/automations/:type'), async ({ params, request }) => {
    await delay(380)
    const denied = requireAdmin()
    if (denied) return denied
    const type = automationTypeSchema.safeParse(params.type)
    if (!type.success) return apiError(404, 'NOT_FOUND', 'Automatización no encontrada')
    const parsed = automationUpdateSchema.safeParse(await request.json())
    if (!parsed.success)
      return apiError(400, 'VALIDATION_ERROR', 'Datos inválidos', parsed.error.issues)
    const i = automations.findIndex((a) => a.type === type.data)
    const current = automations[i]
    if (!current) return apiError(404, 'NOT_FOUND', 'Automatización no encontrada')
    const merged = { ...current.config, ...parsed.data.config }
    const config = automationConfigSchemas[type.data].safeParse(merged)
    if (!config.success) {
      return apiError(400, 'VALIDATION_ERROR', 'Configuración inválida', config.error.issues)
    }
    const next: Automation = {
      ...current,
      enabled: parsed.data.enabled ?? current.enabled,
      config: config.data as Record<string, unknown>,
      updatedAt: new Date().toISOString(),
    }
    automations[i] = next
    return json(next)
  }),
]
