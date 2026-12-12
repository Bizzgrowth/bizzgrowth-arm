import { type ImageFormat, sniffImageFormat } from '@inmobiliaria/contracts'
import { isSafeKey } from '../../integrations/storage/files'

/*
 * VIDEO PARA ESTADOS / REELS del copiloto: decisiones PURAS (sin ffmpeg; se prueban aparte).
 * Formato 9:16 (1080×1920, 30 cps), 15–30 s, hasta 8 fotos con movimiento suave (Ken Burns: acercar,
 * alejar o recorrer, alternados) y fundidos entre ellas; textos con los datos REALES de la ficha
 * (los arma la API) y el logo de la inmobiliaria si existe. H.264 + AAC en silencio (sin música:
 * nada con licencia dudosa), `+faststart`, < 16 MB para WhatsApp.
 *
 * Seguridad del filtro: NINGÚN texto viaja dentro del filtro de ffmpeg. Cada texto va en su archivo
 * (`textfile=`, con `expansion=none`: sin `%{…}`), las fotos, el logo y las fuentes se copian a la
 * carpeta del trabajo con nombres fijos (`p0`, `logo`, `bold.ttf`) y ffmpeg corre allí (rutas
 * relativas, sin comillas ni dos puntos que escapar). Las fotos llevan su demuxer FORZADO por firma.
 */

export const REEL = {
  width: 1080,
  height: 1920,
  fps: 30,
  minSeconds: 15,
  maxSeconds: 30,
  defaultSeconds: 20,
  maxPhotos: 8,
  /** Duración del fundido entre fotos (s). */
  fade: 0.7,
  /** Tope para WhatsApp (16 MB) con margen. */
  targetBytes: 15 * 1024 * 1024,
  /** Tasa máxima de video (kb/s); se baja si la duración no cabe en el tope. */
  maxKbps: 4500,
  /** Margen seguro: la barra de progreso y el nombre (arriba) y «Responder» (abajo) de WhatsApp. */
  safeTop: 120,
  safeBottom: 230,
  side: 72,
  /** Cierre: «Agenda tu visita» los últimos segundos. */
  ctaSeconds: 3.2,
} as const

export interface ReelTexts {
  /** «EN VENTA · APARTAMENTO» */
  kicker: string | null
  title: string
  price: string | null
  zone: string | null
  /** «3 hab. · 2 baños · 85 m² · 1 parq.» */
  facts: string | null
  /** Texto destacado que pidió la persona («¡Estrena!»). */
  highlight: string | null
  /** Cierre («Agenda tu visita · Andina Propiedades»). */
  cta: string | null
}

/** Trabajo de la cola `media-copilot-video` (solo claves de archivos y textos; ningún chat). */
export interface ReelJob {
  videoId: string
  tenantId: string
  photos: string[]
  logo: string | null
  seconds: number
  texts: ReelTexts
  output: string
}

export const reelOutputKey = (tenantId: string, videoId: string) =>
  `${tenantId}/whatsapp/copilot-videos/${videoId}.mp4`

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** Nunca: originales con EXIF (`source.*`) ni carpetas internas de subidas. */
const INTERNAL = /(?:^|\/)(?:source\.[^/]*|\.tus|\.tmp)(?:\/|$)/i

/** Texto de una línea: sin saltos ni caracteres de control, recortado. */
export function cleanText(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null
  // biome-ignore lint/suspicious/noControlCharactersInRegex: se QUITAN los de control a propósito.
  const s = v.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/\s+/g, ' ')
  const t = s.trim()
  if (!t) return null
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t
}

const ownKey = (tenantId: string, key: unknown): key is string =>
  typeof key === 'string' &&
  isSafeKey(key) &&
  !key.includes('..') &&
  !INTERNAL.test(key) &&
  (key.startsWith(`${tenantId}/`) || key.startsWith('seed/'))

/** Valida el trabajo tal como llega de la cola (lo que no cuadra = null: no se procesa). */
export function parseReelJob(raw: Record<string, unknown>): ReelJob | null {
  const { videoId, tenantId } = raw
  if (typeof videoId !== 'string' || !UUID.test(videoId)) return null
  if (typeof tenantId !== 'string' || !UUID.test(tenantId)) return null
  if (raw.output !== reelOutputKey(tenantId, videoId)) return null
  const photos = Array.isArray(raw.photos) ? raw.photos.filter((k) => ownKey(tenantId, k)) : []
  if (!photos.length || photos.length > REEL.maxPhotos) return null
  const logo = ownKey(tenantId, raw.logo) ? raw.logo : null
  const t = (raw.texts ?? {}) as Record<string, unknown>
  const title = cleanText(t.title, 80)
  if (!title) return null
  return {
    videoId,
    tenantId,
    photos,
    logo,
    seconds: clampSeconds(raw.seconds),
    texts: {
      kicker: cleanText(t.kicker, 40),
      title,
      price: cleanText(t.price, 30),
      zone: cleanText(t.zone, 48),
      facts: cleanText(t.facts, 60),
      highlight: cleanText(t.highlight, 40),
      cta: cleanText(t.cta, 60),
    },
    output: raw.output,
  }
}

export function clampSeconds(v: unknown): number {
  const n = Math.round(Number(v))
  if (!Number.isFinite(n) || n <= 0) return REEL.defaultSeconds
  return Math.min(REEL.maxSeconds, Math.max(REEL.minSeconds, n))
}

/** Demuxer de ffmpeg FORZADO por la firma de la foto (null = formato que no se usa en el video). */
export function photoDemuxer(head: Uint8Array): string | null {
  const f: ImageFormat | null = sniffImageFormat(head)
  if (f === 'jpeg') return 'jpeg_pipe'
  if (f === 'png') return 'png_pipe'
  if (f === 'webp') return 'webp_pipe'
  return null
}

/** Segundos por foto y momento de cada fundido (la suma, menos los fundidos, = la duración). */
export function timeline(count: number, seconds: number) {
  const fade = count > 1 ? REEL.fade : 0
  const per = (seconds + (count - 1) * fade) / count
  const offsets = Array.from({ length: Math.max(count - 1, 0) }, (_, i) =>
    round3((i + 1) * (per - fade)),
  )
  return { per: round3(per), fade, offsets, frames: Math.round(per * REEL.fps) }
}

const round3 = (n: number) => Math.round(n * 1000) / 1000

function greedy(words: string[], limit: number): string[] {
  const lines: string[] = []
  let cur = ''
  for (const word of words) {
    const next = cur ? `${cur} ${word}` : word
    if (next.length <= limit || !cur) cur = next
    else {
      lines.push(cur)
      cur = word
    }
  }
  if (cur) lines.push(cur)
  return lines
}

/**
 * Partir un texto en líneas de hasta `perLine` caracteres (por palabras), máximo `maxLines`, y
 * EQUILIBRADAS («Apartamento Mirador / del Parque», no «Apartamento Mirador del / Parque»).
 */
export function wrapText(text: string, perLine: number, maxLines: number): string[] {
  const words = text.split(' ')
  const lines = greedy(words, perLine)
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines)
    kept[maxLines - 1] = `${kept[maxLines - 1]?.replace(/[\s.,;:]+$/, '')}…`
    return kept
  }
  for (let limit = Math.ceil(text.length / lines.length); limit < perLine; limit++) {
    const even = greedy(words, limit)
    if (even.length === lines.length) return even
  }
  return lines
}

/** Tamaño de letra para que un texto quepa en el ancho (≈ 0,6 em por carácter en negrita). */
export function fitFontSize(text: string, max: number, min: number, width: number): number {
  const fit = Math.floor(width / (0.6 * Math.max(text.length, 1)))
  return Math.max(min, Math.min(max, fit))
}

/** Tasa de video (kb/s) para que la duración quepa en el tope de WhatsApp (con el audio). */
export function videoKbps(seconds: number, factor = 1): number {
  const budget = (REEL.targetBytes * 8) / 1000 / seconds - 48
  return Math.max(800, Math.floor(Math.min(REEL.maxKbps, budget) * factor))
}
