import {
  COPILOT_IMAGE_MODEL_DEFAULT,
  COPILOT_IMAGE_USD_1K,
  type CopilotImagesConfig,
  type CopilotPhotoVersion,
  type CopilotWebConfig,
  copilotImagesConfigSchema,
  copilotPhotoVersionsQuerySchema,
  copilotWebConfigSchema,
  defaultCopilotImagesConfig,
  defaultCopilotWebConfig,
} from '@inmobiliaria/contracts'
import { type HttpHandler, http } from 'msw'
import { apiError, demoImage, hoursAgo, json, requireAdmin, v1 } from './shared-b'

/*
 * Simulacro de «Imágenes con IA» del copiloto (Configuración › Notificaciones) y del
 * historial de versiones de una foto (ficha › fotos) para revisarlos con `VITE_USE_MOCKS=true`.
 */

let images: { config: CopilotImagesConfig; updatedAt: string | null } = {
  config: { ...defaultCopilotImagesConfig(), enabled: true },
  updatedAt: null,
}
const USED_TODAY = 7

let web: { config: CopilotWebConfig; updatedAt: string | null } = {
  config: defaultCopilotWebConfig(),
  updatedAt: null,
}
const webState = () => ({ ...web, usedToday: 3, service: true })

const state = () => ({
  ...images,
  usedToday: USED_TODAY,
  costTodayUsd: Math.round(USED_TODAY * COPILOT_IMAGE_USD_1K * 10_000) / 10_000,
  usdPerImage: COPILOT_IMAGE_USD_1K,
})

/** Versiones de demostración: la original, una vista previa vencida y la guardada. */
function versionsOf(url: string): CopilotPhotoVersion[] {
  const base = {
    aspectRatio: '4:3',
    width: 1200,
    height: 896,
    model: COPILOT_IMAGE_MODEL_DEFAULT,
    costUsd: COPILOT_IMAGE_USD_1K,
  }
  return [
    {
      ...base,
      id: 'v-original',
      number: null,
      basedOn: null,
      state: 'original',
      instruction: null,
      url,
      model: null,
      costUsd: null,
      memberName: null,
      createdAt: hoursAgo(72),
    },
    {
      ...base,
      id: 'v-1',
      number: 1,
      basedOn: null,
      state: 'expired',
      instruction: 'Más luz y el cielo azul',
      url: null,
      memberName: 'Laura Gómez',
      createdAt: hoursAgo(50),
    },
    {
      ...base,
      id: 'v-2',
      number: 2,
      basedOn: null,
      state: 'preview',
      instruction: 'Enderézala y quita las cajas del piso',
      url: demoImage('photo-1502672260266-1c1ef2d93688', 640),
      memberName: 'Laura Gómez',
      createdAt: hoursAgo(26),
    },
    {
      ...base,
      id: 'v-3',
      number: 3,
      basedOn: 2,
      state: 'saved',
      instruction: 'Igual a la 2 pero con un poco más de calidez',
      url: demoImage('photo-1505691938895-1758d7feb511', 640),
      memberName: 'Carolina Pérez',
      createdAt: hoursAgo(25),
    },
  ]
}

export const copilotImagesHandlers: HttpHandler[] = [
  http.get(v1('/tenant/copilot/images'), () => requireAdmin() ?? json(state())),
  http.put(v1('/tenant/copilot/images'), async ({ request }) => {
    const denied = requireAdmin()
    if (denied) return denied
    const parsed = copilotImagesConfigSchema.safeParse(await request.json())
    if (!parsed.success) return apiError(400, 'VALIDATION_ERROR', 'Revisa los números')
    images = { config: parsed.data, updatedAt: new Date().toISOString() }
    return json(state())
  }),
  // «Búsqueda en internet» (apagada por defecto, con buscador en el servidor).
  http.get(v1('/tenant/copilot/web'), () => requireAdmin() ?? json(webState())),
  http.put(v1('/tenant/copilot/web'), async ({ request }) => {
    const denied = requireAdmin()
    if (denied) return denied
    const parsed = copilotWebConfigSchema.safeParse(await request.json())
    if (!parsed.success) return apiError(400, 'VALIDATION_ERROR', 'Revisa el tope')
    web = { config: parsed.data, updatedAt: new Date().toISOString() }
    return json(webState())
  }),
  http.get(v1('/tenant/copilot/photo-versions'), ({ request }) => {
    const q = new URL(request.url).searchParams
    const parsed = copilotPhotoVersionsQuerySchema.safeParse({
      propertyId: q.get('propertyId'),
      url: q.get('url'),
    })
    if (!parsed.success) return apiError(400, 'VALIDATION_ERROR', 'Datos inválidos')
    return json({
      propertyId: parsed.data.propertyId,
      photoUrl: parsed.data.url,
      versions: versionsOf(parsed.data.url),
    })
  }),
]
