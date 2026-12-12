import {
  COPILOT_IMAGE_RATIO_KEYS,
  COPILOT_IMAGE_RATIOS,
  type CopilotImageRatio,
  closestImageRatio,
  isCopilotImageRatio,
} from '@inmobiliaria/contracts'

/*
 * FORMATOS de las imágenes (COPILOTO.md §10.3). Editar conserva el formato de la foto (lo
 * decide el servicio de IA con la relación soportada más cercana); varios formatos a la vez = una
 * vista previa por formato (cada una cuenta en el tope).
 *
 * LA IA DECIDE el formato, no un regex en español (el dueño: «puede responder cualquier
 * idioma»). La IA del copiloto traduce «historia / story / reel / estado» → 9:16, «cuadrada /
 * square / quadrada» → 1:1, feed → 4:5, portal → 4:3… y manda en `edit_image` / `create_image`:
 *   - `formats`: relaciones EXACTAS de la tabla (`COPILOT_IMAGE_RATIOS`);
 *   - `fit`: 'crop' (recorte centrado) | 'extend' (completar los bordes con IA);
 *   - `format_only`: true si SOLO pidió cambiar el formato (con crop: sin IA y sin costo);
 *   - «Instagram» sin decir cuál → la IA PREGUNTA ella misma (4:5 o 1:1), sin acción.
 * Aquí solo se VALIDA y NORMALIZA eso: una relación no soportada → la más cercana con nota; y, si la
 * IA no dio `formats`, las relaciones NUMÉRICAS escritas («16:9», «9x16») sirven de respaldo (no
 * dependen del idioma). Ninguna palabra decide la intención.
 */

export type Fit = 'crop' | 'extend'

export interface FormatPlan {
  /** Formatos pedidos (vacío = conservar el de la foto o, al crear, el que corresponda). */
  ratios: CopilotImageRatio[]
  fit: Fit | null
  /** Solo se pidió cambiar el formato (con `crop`: sin IA). Lo decide la IA (`format_only`). */
  formatOnly: boolean
  /** Explicaciones para la vista previa (relación no soportada, cómo se cambió el formato). */
  notes: string[]
}

export interface FormatParams {
  formats?: unknown
  fit?: unknown
  format_only?: unknown
}

/** Relaciones soportadas (para la descripción que lee la IA). */
export const RATIO_LIST = COPILOT_IMAGE_RATIO_KEYS.join(', ')

const RATIO = /^(\d{1,2})\s*[:x×]\s*(\d{1,2})$/
/** Respaldo numérico del texto: «16:9», «9x16», «4 × 5» (cualquier idioma). */
const RATIO_IN_TEXT = /(?<!\d)(\d{1,2})\s*[:x×]\s*(\d{1,2})(?!\d)/gi

const EXTEND_NOTE =
  'Completé los bordes con IA para no cortar ni deformar nada; si prefieres recortarla, dime «recórtala».'
const CROP_NOTE = 'La recorté centrada; si prefieres completar los bordes, dime «complétala».'

/** Plan de formatos: lo que decidió la IA (`formats`, `fit`, `format_only`), validado. */
export function formatPlan(text: string, params: FormatParams): FormatPlan {
  const notes: string[] = []
  const ratios: CopilotImageRatio[] = []
  const add = (r: CopilotImageRatio) => {
    if (!ratios.includes(r)) ratios.push(r)
  }
  const fromAi = (Array.isArray(params.formats) ? params.formats : [params.formats])
    .map((v) => String(v ?? '').trim())
    .filter((v) => RATIO.test(v))
  // Si la IA dio formatos, mandan ELLOS: entiende «prefiero la 9:16, no la 16:9», que el texto
  // leído a ciegas convertía en dos vistas previas. El texto es el respaldo.
  const fromText = fromAi.length
    ? []
    : [...(text ?? '').matchAll(RATIO_IN_TEXT)].map((m) => `${m[1]}:${m[2]}`)
  for (const raw of [...fromAi, ...fromText]) {
    const m = RATIO.exec(raw)
    if (!m) continue
    const w = Number(m[1])
    const h = Number(m[2])
    const key = `${w}:${h}`
    if (isCopilotImageRatio(key)) add(key)
    else if (w > 0 && h > 0) {
      const near = closestImageRatio(w, h)
      notes.push(`El modelo no hace ${key}; usé ${near}, el más cercano.`)
      add(near)
    }
  }
  const aiFit: Fit | null = params.fit === 'crop' || params.fit === 'extend' ? params.fit : null
  // Sin decir cómo: completar (no deforma ni corta nada) y la vista previa lo explica.
  const fit: Fit | null = ratios.length ? (aiFit ?? 'extend') : null
  if (fit === 'extend' && !aiFit) notes.push(EXTEND_NOTE)
  if (fit === 'crop') notes.push(CROP_NOTE)
  const formatOnly = ratios.length > 0 && params.format_only === true
  return { ratios, fit, formatOnly, notes: [...new Set(notes)] }
}

/** «9:16 · 768×1376» para la vista previa. */
export function formatLabel(ratio: string | null, w: number | null, h: number | null): string {
  const size = w && h ? `${w}×${h}` : ''
  return [ratio ?? '', size].filter(Boolean).join(' · ')
}

/** Uso del formato (ver la tabla `COPILOT_IMAGE_RATIOS`). */
export const ratioUse = (r: CopilotImageRatio) => COPILOT_IMAGE_RATIOS[r].use
