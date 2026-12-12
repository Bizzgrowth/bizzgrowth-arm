import { AppError } from './errors'
import { stripImageMetadata } from './image-metadata'

/*
 * Imágenes que se GUARDAN TAL CUAL (logo, avatar, adjuntos de escalaciones). Las fotos de
 * propiedades no pasan por aquí: el servicio `media` las vuelve a codificar siempre.
 *
 * 1. Metadatos fuera (`image-metadata.ts`): EXIF/XMP/IPTC con GPS, cámara, autor… y todo lo que
 *    venga DESPUÉS del final de la imagen (un ZIP, PDF o HTML anexado queda cortado).
 * 2. Políglotas: si lo que queda todavía contiene marcado ejecutable (HTML/JS/PHP/SVG), un
 *    directorio ZIP o una cabecera PDF, se RECHAZA. Los marcadores son largos (≥ 6 bytes con su
 *    separador) para que unos datos comprimidos al azar no los formen por casualidad.
 * Defensa adicional al servir: `nosniff`, tipo explícito por extensión y CSP `default-src 'none'`
 * (routes/media.ts y Caddyfile), así que ni un políglota que pasara se ejecutaría.
 */

const MARKUP =
  /<(?:script|html|body|iframe|object|embed|meta|form|base)[\s/>]|<svg\s+(?:xmlns|width|height|viewbox|version|onload)|<!doctype\s|<\?php\s|javascript:|vbscript:|\bon(?:load|error|click|mouseover)\s*=/i

/** Qué esconde la imagen además de la imagen; null si nada. */
export function hiddenPayloadOf(bytes: Uint8Array): string | null {
  const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('latin1')
  if (MARKUP.test(text)) return 'html'
  // Un lector de PDF acepta la cabecera en el primer KB; uno de ZIP busca el directorio al final.
  if (text.slice(0, 1024).includes('%PDF-')) return 'pdf'
  const tail = text.slice(Math.max(0, text.length - 65_557))
  if (tail.includes('PK\x05\x06') || tail.includes('PK\x06\x06')) return 'zip'
  return null
}

const REJECTED =
  'La imagen contiene datos que no son de imagen (posible archivo malicioso). Vuelve a exportarla desde tu editor o súbela en otro formato'

/**
 * Bytes que se guardan: sin metadatos, sin anexos y sin contenido oculto. 415 si la estructura
 * no es válida o esconde otra cosa.
 */
export function safeStoredImage(bytes: Uint8Array, mime: string): Uint8Array {
  const clean = stripImageMetadata(bytes, mime)
  if (!clean) {
    throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'La imagen está dañada o incompleta')
  }
  if (hiddenPayloadOf(clean)) throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', REJECTED)
  return clean
}
