import { z } from 'zod'
import { isoDateTimeSchema } from './common'

/*
 * IMÁGENES CON IA DEL COPILOTO (docs/arquitectura/COPILOTO.md §10). El equipo autorizado
 * edita, embellece y crea imágenes con Gemini Image desde WhatsApp; nunca los clientes (el Empleado
 * IA de clientes no tiene esta herramienta). Todo resultado es una VISTA PREVIA en el chat; guardar
 * en una publicación pide el SÍ de la misma persona y entra por la subida del panel.
 *
 * Permisos POR PERSONA del copiloto (además de «consultar» y «hacer cambios»), apagados por
 * defecto: `canImages` (crear y editar: gasta saldo) y `canAnalyze` (describir o revisar fotos).
 * Guardar el resultado en una publicación exige además `canEdit`.
 *
 *   GET /v1/tenant/copilot/images → CopilotImagesState   (settings:manage)
 *   PUT /v1/tenant/copilot/images   CopilotImagesConfig → CopilotImagesState
 * Se guarda en `message_formats` (kind `copilot_images`); sin fila = valores por defecto.
 */

/** Modelo por defecto (edición local por instrucción, hasta 14 referencias) y su respaldo. */
export const COPILOT_IMAGE_MODEL_DEFAULT = 'gemini-nano-banana-2.1'
export const COPILOT_IMAGE_MODEL_FALLBACK = 'gemini-3.1-flash-lite-image'
/** Costo oficial de una imagen 1K (1.120 tokens de salida a USD 30/M). */
export const COPILOT_IMAGE_USD_1K = 0.0336
/** Máximo de modelos de imagen en la cadena (el principal y respaldos). */
export const COPILOT_IMAGE_CHAIN_MAX = 3
/** Referencias (fotos) que acepta el modelo en una petición. */
export const COPILOT_IMAGE_MAX_REFS = 14

/*
 * FORMATOS (relación de aspecto) que acepta Gemini Image (tabla oficial de Nano Banana 2.1, 1K):
 * los 10 de siempre y 21:9; los extremos 1:4, 4:1, 1:8 y 8:1 solo los acepta Nano Banana 2.1.
 */
export const COPILOT_IMAGE_RATIOS = {
  '1:1': { w: 1024, h: 1024, use: 'Cuadrada (feed de Instagram, Facebook, catálogos)' },
  '4:5': { w: 928, h: 1152, use: 'Vertical de feed (Instagram, Facebook)' },
  '3:4': { w: 896, h: 1200, use: 'Vertical clásica' },
  '2:3': { w: 848, h: 1264, use: 'Vertical de afiche o Pinterest' },
  '9:16': { w: 768, h: 1376, use: 'Historias y estados (Instagram, WhatsApp, TikTok, reels)' },
  '4:3': { w: 1200, h: 896, use: 'Galería y portada del portal (formato del catálogo)' },
  '5:4': { w: 1152, h: 928, use: 'Horizontal casi cuadrada' },
  '3:2': { w: 1264, h: 848, use: 'Horizontal de cámara' },
  '16:9': { w: 1376, h: 768, use: 'Horizontal ancha (YouTube, pantallas, portadas)' },
  '21:9': { w: 1584, h: 672, use: 'Panorámica' },
  '1:4': { w: 512, h: 2048, use: 'Banner vertical (solo Nano Banana 2.1)' },
  '4:1': { w: 2048, h: 512, use: 'Banner horizontal (solo Nano Banana 2.1)' },
  '1:8': { w: 384, h: 3072, use: 'Tira vertical (solo Nano Banana 2.1)' },
  '8:1': { w: 3072, h: 384, use: 'Tira horizontal (solo Nano Banana 2.1)' },
} as const
export type CopilotImageRatio = keyof typeof COPILOT_IMAGE_RATIOS
export const COPILOT_IMAGE_RATIO_KEYS = Object.keys(COPILOT_IMAGE_RATIOS) as CopilotImageRatio[]
/** Formato de las fotos del catálogo (galería y portada del portal): 4:3 horizontal. */
export const COPILOT_CATALOG_RATIO: CopilotImageRatio = '4:3'
export const isCopilotImageRatio = (v: string): v is CopilotImageRatio =>
  Object.hasOwn(COPILOT_IMAGE_RATIOS, v)

/** Relación soportada más cercana a `w:h` (comparando el logaritmo de la proporción). */
export function closestImageRatio(w: number, h: number): CopilotImageRatio {
  const target = Math.log(w / h)
  let best: CopilotImageRatio = '1:1'
  let gap = Number.POSITIVE_INFINITY
  for (const k of COPILOT_IMAGE_RATIO_KEYS) {
    const r = COPILOT_IMAGE_RATIOS[k]
    const d = Math.abs(Math.log(r.w / r.h) - target)
    if (d < gap - 1e-9) {
      gap = d
      best = k
    }
  }
  return best
}

/**
 * Topes por defecto (imágenes generadas en 24 h), envío de TODAS las fotos de una publicación
 * («mándame todas las fotos»: juntas, como un bloque, máximo `sendMax` por respuesta) y días que se
 * conservan las vistas previas nunca guardadas.
 */
export const COPILOT_IMAGES_DEFAULTS = {
  memberDaily: 20,
  tenantDaily: 100,
  sendMax: 40,
  previewDays: 30,
  /** videos para estados/reels por inmobiliaria en 24 h (sin IA, pero gastan CPU). */
  videoDaily: 10,
} as const

export const copilotImagesConfigSchema = z.strictObject({
  /** Interruptor «Imágenes con IA» de la inmobiliaria (además del permiso de cada persona). */
  enabled: z.boolean().default(false),
  memberDaily: z.number().int().min(1).max(200).default(COPILOT_IMAGES_DEFAULTS.memberDaily),
  tenantDaily: z.number().int().min(1).max(2000).default(COPILOT_IMAGES_DEFAULTS.tenantDaily),
  /** «Mándame todas las fotos»: máximo de fotos por respuesta (salud de la línea). */
  sendMax: z.number().int().min(1).max(60).default(COPILOT_IMAGES_DEFAULTS.sendMax),
  /** Días que se conservan las vistas previas NUNCA guardadas (después se borra el archivo). */
  previewDays: z.number().int().min(1).max(365).default(COPILOT_IMAGES_DEFAULTS.previewDays),
  /**
   * tope de videos para estados/reels por inmobiliaria en 24 h. NO depende del interruptor
   * de imágenes con IA (el video no usa IA de imágenes: lo arma nuestro servicio `media`).
   */
  videoDaily: z.number().int().min(1).max(100).default(COPILOT_IMAGES_DEFAULTS.videoDaily),
})
export type CopilotImagesConfig = z.infer<typeof copilotImagesConfigSchema>
export type CopilotImagesConfigInput = z.input<typeof copilotImagesConfigSchema>
export const defaultCopilotImagesConfig = (): CopilotImagesConfig =>
  copilotImagesConfigSchema.parse({})

export const copilotImagesStateSchema = z.object({
  config: copilotImagesConfigSchema,
  /** Fila guardada (null = valores por defecto). */
  updatedAt: isoDateTimeSchema.nullable(),
  /** Imágenes generadas por la inmobiliaria en las últimas 24 h y su costo aproximado (USD). */
  usedToday: z.number().int(),
  costTodayUsd: z.number(),
  /** Costo aproximado por imagen 1K (para mostrarlo en el panel). */
  usdPerImage: z.number(),
})
export type CopilotImagesState = z.infer<typeof copilotImagesStateSchema>

/*
 * «Modelo para imágenes» de la PLATAFORMA (Consola › IA, superadministrador), separado de la cadena
 * de texto: el modelo principal de Gemini Image y su respaldo. Al guardar se verifica cada uno con
 * una llamada real mínima con la clave de Gemini. El modelo NUNCA se supone: vacía = las
 * imágenes no funcionan y el copiloto dice que falta configurarlo (los valores por defecto son solo
 * la SUGERENCIA del panel: `COPILOT_IMAGE_MODEL_DEFAULT` y su respaldo).
 *   GET /platform/ai/image-routing → AiImageRouting
 *   PUT /platform/ai/image-routing   AiImageRoutingInput → AiImageRouting
 */
const imageModelSchema = z
  .string()
  .trim()
  .min(1, 'Elige un modelo')
  .max(200)
  .regex(/^[\w.:/@-]+$/, 'Modelo inválido')

export const aiImageRoutingInputSchema = z.strictObject({
  models: z
    .array(imageModelSchema)
    .max(COPILOT_IMAGE_CHAIN_MAX, `Máximo ${COPILOT_IMAGE_CHAIN_MAX} modelos`)
    .refine((m) => new Set(m).size === m.length, { message: 'Un modelo no puede repetirse' }),
})
export type AiImageRoutingInput = z.infer<typeof aiImageRoutingInputSchema>

export const aiImageRoutingSchema = z.object({
  models: z.array(z.string()),
  /** `none` = sin modelo configurado: las imágenes no funcionan hasta guardarlo. */
  source: z.enum(['database', 'none']),
  /** Sugerencia del panel cuando no hay ninguno (modelo por defecto y su respaldo). */
  suggested: z.array(z.string()),
  /** Costo aproximado por imagen 1K de cada modelo (precio de salida × 1.120 tokens; null = sin precio). */
  prices: z.array(z.object({ model: z.string(), usdPerImage: z.number().nullable() })),
  updatedAt: isoDateTimeSchema.nullable(),
  /** Modelos de imagen disponibles con la clave de Gemini (verificados) para elegir. */
  available: z.array(
    z.object({ id: z.string(), label: z.string(), available: z.boolean().optional() }),
  ),
  /** Avisos (p. ej. Gemini sin clave o apagado: las imágenes no funcionan). */
  warnings: z.array(z.string()),
})
export type AiImageRouting = z.infer<typeof aiImageRoutingSchema>

/*
 * Historial de VERSIONES de una foto en el panel (ficha › fotos): la original, las vistas previas
 * que salieron de ella con su instrucción y cuál quedó guardada. Lo ve quien ve la propiedad.
 *   GET /v1/tenant/copilot/photo-versions?propertyId=…&url=… → CopilotPhotoVersions (properties:read)
 */
export const COPILOT_PHOTO_VERSION_STATES = ['original', 'preview', 'saved', 'expired'] as const
export const copilotPhotoVersionSchema = z.object({
  id: z.string(),
  /** Número de la vista previa en su chat (null = la foto original). */
  number: z.number().int().nullable(),
  /** Vista previa de la que nace (su número). */
  basedOn: z.number().int().nullable(),
  state: z.enum(COPILOT_PHOTO_VERSION_STATES),
  instruction: z.string().nullable(),
  /** Archivo (privado: sale firmado para quien puede verlo; null = vencido). */
  url: z.string().nullable(),
  aspectRatio: z.string().nullable(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  model: z.string().nullable(),
  costUsd: z.number().nullable(),
  memberName: z.string().nullable(),
  createdAt: isoDateTimeSchema.nullable(),
})
export type CopilotPhotoVersion = z.infer<typeof copilotPhotoVersionSchema>
export const copilotPhotoVersionsSchema = z.object({
  propertyId: z.string(),
  photoUrl: z.string(),
  /** De la original a la más reciente. */
  versions: z.array(copilotPhotoVersionSchema),
})
export type CopilotPhotoVersions = z.infer<typeof copilotPhotoVersionsSchema>
export const copilotPhotoVersionsQuerySchema = z.object({
  propertyId: z.uuid(),
  url: z.string().trim().min(1).max(1000),
})
