import {
  INFRA_ALERT_DEFAULTS,
  type InfraAlertsView,
  type InfraThresholds,
} from '@inmobiliaria/contracts'
import { delay, type HttpHandler, HttpResponse, http } from 'msw'
import { API_BASE } from '@/lib/env'
import { isPlatformAdmin } from './platform'
import { json, minutesAgo } from './shared-b'

/*
 * Avisos del servidor de demostración, para revisar la consola › IA en el navegador con
 * `VITE_USE_MOCKS=true`. Estado en memoria (se reinicia al recargar); datos ficticios.
 */

const P = `${API_BASE}/platform/infra/alerts`
const denied = () =>
  HttpResponse.json(
    { success: false, error: { code: 'NOT_FOUND', message: 'Recurso no encontrado' } },
    { status: 404 },
  )
const guard = async () => {
  await delay(120)
  return isPlatformAdmin() ? null : denied()
}

let state: InfraAlertsView = {
  enabled: true,
  viaTenantId: null,
  thresholds: { ...INFRA_ALERT_DEFAULTS },
  defaults: { ...INFRA_ALERT_DEFAULTS },
  open: [
    {
      key: 'respaldo-externo',
      level: 'warn',
      summary:
        'Respaldo externo sin configurar: las fotos, los videos y los respaldos solo existen en este servidor',
      openedAt: minutesAgo(600),
      lastNotifiedAt: minutesAgo(600),
      notifyCount: 1,
    },
  ],
  lastReportAt: minutesAgo(4),
  lastReportHost: 'bizz',
  targets: 1,
}

export const platformInfraHandlers: HttpHandler[] = [
  http.get(P, async () => (await guard()) ?? json(state)),
  http.patch(P, async ({ request }) => {
    const d = await guard()
    if (d) return d
    const b = (await request.json().catch(() => ({}))) as Partial<InfraThresholds> & {
      enabled?: boolean
      viaTenantId?: string | null
    }
    const { enabled, viaTenantId, ...rest } = b
    state = {
      ...state,
      ...(enabled === undefined ? {} : { enabled }),
      ...(viaTenantId === undefined ? {} : { viaTenantId }),
      thresholds: { ...state.thresholds, ...rest },
    }
    return json(state)
  }),
  http.post(
    `${P}/test`,
    async () => (await guard()) ?? json({ targets: state.targets, sent: state.targets }),
  ),
]
