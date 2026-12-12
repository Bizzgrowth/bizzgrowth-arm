import type { MessageMedia } from '@inmobiliaria/contracts'

/** `m:ss` (o `h:mm:ss`) de una duración en milisegundos o segundos. */
export function clock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}

const SIZE = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 1 })

/** «1,2 MB», «320 KB». */
export function fileSize(bytes: number | null | undefined): string {
  if (!bytes || bytes < 0) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${SIZE.format(bytes / 1024)} KB`
  return `${SIZE.format(bytes / 1024 / 1024)} MB`
}

/** Extensión visible de un documento (por el nombre o el tipo). */
export function extensionOf(media: Pick<MessageMedia, 'name' | 'mime'>): string {
  const fromName = media.name?.split('.').pop()
  if (fromName && fromName.length <= 5 && fromName !== media.name) return fromName.toUpperCase()
  const sub = media.mime.split('/')[1]?.split(/[;+.-]/)[0] ?? ''
  return sub ? sub.slice(0, 4).toUpperCase() : 'ARCHIVO'
}

/** Familia del documento (para el color y el ícono de la tarjeta). */
export function documentFamily(
  media: Pick<MessageMedia, 'name' | 'mime'>,
): 'pdf' | 'sheet' | 'doc' | 'slides' | 'zip' | 'text' | 'other' {
  const ext = extensionOf(media).toLowerCase()
  if (ext === 'pdf') return 'pdf'
  if (['xls', 'xlsx', 'csv', 'ods', 'numbers'].includes(ext)) return 'sheet'
  if (['doc', 'docx', 'odt', 'rtf', 'pages'].includes(ext)) return 'doc'
  if (['ppt', 'pptx', 'odp', 'key'].includes(ext)) return 'slides'
  if (['zip', 'rar', '7z', 'gz', 'tar'].includes(ext)) return 'zip'
  if (['txt', 'md', 'json', 'xml'].includes(ext)) return 'text'
  return 'other'
}

/** URL que el navegador puede mostrar de una foto (vista previa web si el original es HEIC…). */
export const displayImageUrl = (m: MessageMedia, size: 'thumb' | 'full') =>
  (size === 'thumb' ? (m.thumbUrl ?? m.previewUrl) : m.previewUrl) ??
  (isWebImage(m.mime) ? m.url : null)

const WEB_IMAGES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']
export const isWebImage = (mime: string) => WEB_IMAGES.includes(mime.toLowerCase())

/**
 * Audio que suena en TODOS los navegadores: la versión AAC del servicio `media` si existe
 * (Safari/iOS no reproduce OGG/Opus ni WebM); si no, el original.
 */
export const playableAudioUrl = (m: MessageMedia): string => m.playUrl ?? m.url
