import {
  type AiImageRouting,
  aiImageRoutingInputSchema,
  COPILOT_IMAGE_MODEL_DEFAULT,
  COPILOT_IMAGE_MODEL_FALLBACK,
  COPILOT_IMAGE_USD_1K,
} from '@inmobiliaria/contracts'
import { delay, type HttpHandler, http } from 'msw'
import { API_BASE } from '@/lib/env'
import { isPlatformAdmin } from './platform'
import { apiError, json } from './shared-b'

/*
 * «Modelo para imágenes» de la consola › IA en modo demo. Empieza SIN modelo (como una
 * instalación nueva: las imágenes no funcionan hasta guardarlo). Al guardar se «verifica» cada
 * modelo: el que Google lista como no disponible responde 400 con el motivo, como la API real.
 */

const url = (path: string) => `${API_BASE}/platform/ai${path}`

const AVAILABLE: AiImageRouting['available'] = [
  { id: COPILOT_IMAGE_MODEL_DEFAULT, label: 'Nano Banana 2.1', available: true },
  { id: COPILOT_IMAGE_MODEL_FALLBACK, label: 'Gemini 3.1 Flash Lite Image', available: true },
  { id: 'gemini-3-pro-image', label: 'Gemini 3 Pro Image', available: true },
  { id: 'imagen-5-preview', label: 'Imagen 5 (vista previa)', available: false },
]
const PRICES: AiImageRouting['prices'] = [
  { model: COPILOT_IMAGE_MODEL_DEFAULT, usdPerImage: COPILOT_IMAGE_USD_1K },
  { model: COPILOT_IMAGE_MODEL_FALLBACK, usdPerImage: 0.0336 },
  { model: 'gemini-3-pro-image', usdPerImage: 0.134 },
  { model: 'imagen-5-preview', usdPerImage: null },
]

let models: string[] = []
let updatedAt: string | null = null

const routing = (): AiImageRouting => ({
  models,
  source: models.length ? 'database' : 'none',
  suggested: [COPILOT_IMAGE_MODEL_DEFAULT, COPILOT_IMAGE_MODEL_FALLBACK],
  prices: PRICES,
  updatedAt,
  available: AVAILABLE,
  warnings: [],
})

const notFound = () => apiError(404, 'NOT_FOUND', 'Recurso no encontrado')

export const platformAiImageHandlers: HttpHandler[] = [
  http.get(url('/image-routing'), async () => {
    await delay(120)
    return isPlatformAdmin() ? json(routing()) : notFound()
  }),
  http.put(url('/image-routing'), async ({ request }) => {
    await delay(600)
    if (!isPlatformAdmin()) return notFound()
    const parsed = aiImageRoutingInputSchema.safeParse(await request.json())
    if (!parsed.success) {
      return apiError(400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Datos inválidos')
    }
    const broken = parsed.data.models.find(
      (m) => AVAILABLE.find((a) => a.id === m)?.available === false,
    )
    if (broken) {
      return apiError(
        400,
        'BAD_REQUEST',
        `El modelo ${broken} no respondió con la clave de Gemini: elige otro.`,
      )
    }
    models = parsed.data.models
    updatedAt = new Date().toISOString()
    return json(routing())
  }),
]
