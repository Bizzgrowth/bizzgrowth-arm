/*
 * Tipos de archivo y límites de la multimedia de propiedades (SIN Zod: lo importa la web en
 * el chunk del formulario y la API para validar). Fuente ÚNICA de los límites.
 *
 * Decisiones (ver docs/arquitectura/API.md §11):
 *  - Fotos hasta 25 MB (fotos de cámara/iPhone en HEIC o JPEG de 48 MP rondan 10–20 MB).
 *  - Videos hasta 2 GB por archivo (≈ 15 min de video 4K de teléfono); se suben por partes y
 *    reanudables (tus) y el servidor los convierte a MP4 H.264 ≤ 1080p.
 *  - Hasta 50 fotos y 20 videos por propiedad.
 *  - WhatsApp no acepta videos de más de 16 MB: se genera una versión ligera aparte.
 */

const MB = 1024 * 1024

export const PROPERTY_IMAGE_MAX_BYTES = 25 * MB
export const PROPERTY_VIDEO_MAX_BYTES = 2 * 1024 * MB
/** Subida simple (multipart en una sola petición): solo para archivos pequeños/compatibilidad. */
export const PROPERTY_SIMPLE_UPLOAD_MAX_BYTES = 100 * MB
export const PROPERTY_MAX_IMAGES = 50
export const PROPERTY_MAX_VIDEOS = 20
/** Tamaño de cada parte de la subida reanudable (tus). Pequeño para redes móviles lentas. */
export const MEDIA_UPLOAD_CHUNK_BYTES = 16 * MB
/** Límite de WhatsApp para videos (16 MB). El servidor apunta un poco por debajo. */
export const WHATSAPP_VIDEO_MAX_BYTES = 16 * MB

export const MEDIA_KINDS = ['image', 'video'] as const
export type MediaKind = (typeof MEDIA_KINDS)[number]

export const PROPERTY_MEDIA_STATUSES = ['processing', 'ready', 'failed'] as const
export type PropertyMediaStatus = (typeof PROPERTY_MEDIA_STATUSES)[number]

/**
 * Tipos MIME aceptados (canónicos). HEIC/HEIF = fotos de iPhone; GIF animado se conserva; TIFF
 * y BMP se convierten igual que el resto. JPEG XL no (ver `image-signature.ts`). El tipo REAL lo decide la firma del
 * archivo (`image-signature.ts`); el tipo y la extensión del cliente solo son una primera pista.
 */
export const PROPERTY_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/heic',
  'image/heif',
  'image/gif',
  'image/tiff',
  'image/bmp',
] as const

export const PROPERTY_VIDEO_MIME_TYPES = [
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/x-matroska',
  'video/x-msvideo',
  'video/3gpp',
  'video/3gpp2',
  'video/mpeg',
  'video/mp2t',
  'video/x-ms-wmv',
] as const

/** Extensión → MIME canónico. Los navegadores a menudo no dan tipo para HEIC, MKV o AVI. */
export const PROPERTY_MEDIA_EXTENSIONS: Record<string, { kind: MediaKind; mime: string }> = {
  jpg: { kind: 'image', mime: 'image/jpeg' },
  jpeg: { kind: 'image', mime: 'image/jpeg' },
  jfif: { kind: 'image', mime: 'image/jpeg' },
  png: { kind: 'image', mime: 'image/png' },
  webp: { kind: 'image', mime: 'image/webp' },
  avif: { kind: 'image', mime: 'image/avif' },
  heic: { kind: 'image', mime: 'image/heic' },
  heif: { kind: 'image', mime: 'image/heif' },
  heics: { kind: 'image', mime: 'image/heic' },
  hif: { kind: 'image', mime: 'image/heif' },
  gif: { kind: 'image', mime: 'image/gif' },
  tif: { kind: 'image', mime: 'image/tiff' },
  tiff: { kind: 'image', mime: 'image/tiff' },
  bmp: { kind: 'image', mime: 'image/bmp' },
  dib: { kind: 'image', mime: 'image/bmp' },
  mp4: { kind: 'video', mime: 'video/mp4' },
  m4v: { kind: 'video', mime: 'video/mp4' },
  mov: { kind: 'video', mime: 'video/quicktime' },
  qt: { kind: 'video', mime: 'video/quicktime' },
  webm: { kind: 'video', mime: 'video/webm' },
  mkv: { kind: 'video', mime: 'video/x-matroska' },
  avi: { kind: 'video', mime: 'video/x-msvideo' },
  '3gp': { kind: 'video', mime: 'video/3gpp' },
  '3g2': { kind: 'video', mime: 'video/3gpp2' },
  mpg: { kind: 'video', mime: 'video/mpeg' },
  mpeg: { kind: 'video', mime: 'video/mpeg' },
  ts: { kind: 'video', mime: 'video/mp2t' },
  mts: { kind: 'video', mime: 'video/mp2t' },
  m2ts: { kind: 'video', mime: 'video/mp2t' },
  wmv: { kind: 'video', mime: 'video/x-ms-wmv' },
}

/** Alias de MIME que envían algunos navegadores/sistemas → canónico. */
const MIME_ALIASES: Record<string, string> = {
  'image/jpg': 'image/jpeg',
  'image/pjpeg': 'image/jpeg',
  'image/heic-sequence': 'image/heic',
  'image/heif-sequence': 'image/heif',
  'image/avif-sequence': 'image/avif',
  'image/x-tiff': 'image/tiff',
  'image/x-ms-bmp': 'image/bmp',
  'image/x-bmp': 'image/bmp',
  'image/x-windows-bmp': 'image/bmp',
  'video/x-m4v': 'video/mp4',
  'video/avi': 'video/x-msvideo',
  'video/msvideo': 'video/x-msvideo',
  'video/mkv': 'video/x-matroska',
  'video/mp2p': 'video/mpeg',
}

const ALL_MIMES = new Set<string>([...PROPERTY_IMAGE_MIME_TYPES, ...PROPERTY_VIDEO_MIME_TYPES])

/** Etiquetas cortas para la UI ("JPG, PNG, HEIC…"). */
export const PROPERTY_IMAGE_FORMATS_LABEL =
  'JPG, PNG, WebP, AVIF, HEIC/HEIF (iPhone), GIF, TIFF o BMP'
export const PROPERTY_VIDEO_FORMATS_LABEL = 'MP4, MOV, WebM, MKV, AVI, 3GP, MPEG o WMV'

/** Atributo `accept` del selector de archivos (MIME + extensiones, para HEIC/MKV sin tipo). */
export const PROPERTY_MEDIA_ACCEPT = [
  ...PROPERTY_IMAGE_MIME_TYPES,
  ...PROPERTY_VIDEO_MIME_TYPES,
  ...Object.keys(PROPERTY_MEDIA_EXTENSIONS).map((e) => `.${e}`),
].join(',')

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : ''
}

/**
 * Tipo y MIME canónico de un archivo a partir de su tipo declarado y su nombre. Si el tipo
 * falta o es genérico (`application/octet-stream`), decide la extensión. null = no admitido.
 * (La API verifica además la firma real del contenido.)
 */
export function detectPropertyMedia(
  name: string,
  declaredType: string | null | undefined,
): { kind: MediaKind; mime: string } | null {
  const raw = (declaredType ?? '').split(';')[0]?.trim().toLowerCase() ?? ''
  const mime = MIME_ALIASES[raw] ?? raw
  if (ALL_MIMES.has(mime)) {
    return { kind: mime.startsWith('video/') ? 'video' : 'image', mime }
  }
  const byExt = PROPERTY_MEDIA_EXTENSIONS[extensionOf(name)]
  if (byExt && (mime === '' || mime === 'application/octet-stream' || mime.startsWith(byExt.kind)))
    return byExt
  return null
}

/** Límite en bytes según el tipo. */
export function propertyMediaMaxBytes(kind: MediaKind): number {
  return kind === 'video' ? PROPERTY_VIDEO_MAX_BYTES : PROPERTY_IMAGE_MAX_BYTES
}
