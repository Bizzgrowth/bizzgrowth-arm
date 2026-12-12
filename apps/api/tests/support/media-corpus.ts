import type { MediaAccess } from '../../src/lib/media-access'

/* Claves de ejemplo de /media y su acceso esperado: lo usan media-access.test.ts y la prueba
 * contra Caddy real (security/caddy-media.docker.test.ts). */

export const T = '38d5b822-1226-53c3-a761-5d63e9d3059a'
export const OTHER = '5d6261ca-bcfc-51bf-b30a-006567f736ad'
export const M = '0f0e5bd2-4d1c-4f6e-9a39-2a8f4c1d7e11'
export const U = '7c9e6679-7425-40de-944b-e07fc1f90ae7'

/** Corpus de claves → acceso esperado. Lo reutiliza la prueba contra Caddy real. */
export const MEDIA_CORPUS: [key: string, kind: MediaAccess['kind']][] = [
  [`${T}/properties/${M}/image.webp`, 'public'],
  [`${T}/properties/${M}/thumb.webp`, 'public'],
  [`${T}/properties/${M}/poster.webp`, 'public'],
  [`${T}/properties/${M}/video.mp4`, 'public'],
  [`${T}/properties/${M}/whatsapp.mp4`, 'public'],
  [`${T}/properties/${M}/image-640.avif`, 'public'],
  [`${T}/properties/${M}/hls/master.m3u8`, 'public'],
  [`${T}/properties/${M}/hls/720p/index.m3u8`, 'public'],
  [`${T}/properties/${M}/hls/720p/init.mp4`, 'public'],
  [`${T}/properties/${M}/hls/720p/seg-00001.m4s`, 'public'],
  [`${T}/branding/logo-${U}.webp`, 'public'],
  [`${T}/branding/logo-${U}.svg`, 'public'],
  [`${T}/avatars/${U}-${M}.webp`, 'public'],
  ['seed/apartamento-sala-01.webp', 'public'],
  ['seed/variants/apartamento-sala-01-640.webp', 'public'],
  ['placeholder/house-1.jpg', 'public'],
  // Originales de multimedia: nunca.
  [`${T}/properties/${M}/source.jpg`, 'denied'],
  [`${T}/properties/${M}/source.MOV`, 'denied'],
  [`${T}/properties/${M}/SOURCE.jpg`, 'denied'],
  [`${T}/properties/${M}/hls/source.m3u8`, 'denied'],
  // Privados.
  [`${T}/documents/${U}.pdf`, 'private'],
  [`${T}/escalations/${U}.png`, 'private'],
  [`${T}/whatsapp/${U}.ogg`, 'private'],
  [`${T}/whatsapp/${U}.jpg`, 'private'],
  [`${T}/branding/logo-original-${U}.png`, 'private'],
  [`${T}/avatars/${U}-original-${M}.jpg`, 'private'],
  ['andina/documents/preguntas-frecuentes.pdf', 'private'],
  // Internos y no reconocidos.
  ['.tus/abc', 'denied'],
  ['.tmp/x/video.mp4', 'denied'],
  [`${T}/.tmp/video.mp4`, 'denied'],
  [`${T}/properties/${M}/video.exe`, 'denied'],
  [`${T}/properties/${M}/video.html`, 'denied'],
  [`${T}/properties/${M}/.hidden.webp`, 'denied'],
  [`${T}/properties/${M}/hls/../../documents/x.pdf`, 'denied'],
  [`${T}/properties/image.webp`, 'denied'],
  [`${T}/otra/${U}.webp`, 'denied'],
  [`${T.toUpperCase()}/properties/${M}/image.webp`, 'denied'],
  [`${T}/branding/logo.webp`, 'denied'],
  ['seed/sub/x.webp', 'denied'],
  ['seed/x.svg', 'denied'],
  ['seed/x.mp4', 'denied'],
  ['algo.webp', 'denied'],
  ['', 'denied'],
]
