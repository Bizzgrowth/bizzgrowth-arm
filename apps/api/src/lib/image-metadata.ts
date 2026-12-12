import { crc32 } from 'node:zlib'

/*
 * Quita los metadatos de las imágenes que se guardan TAL CUAL (logo, avatar y adjuntos de
 * escalaciones; las fotos de propiedades no: el servicio `media` las vuelve a codificar).  *
 * Sin decodificar ni recomprimir (la API no tiene libvips): se reescribe el contenedor
 * conservando solo lo necesario para pintar la imagen.
 *  - JPEG: fuera APP1 (EXIF/XMP: GPS, cámara, fecha, autor), APP3–APP15 (IPTC/Photoshop…),
 *    APP2 que no sea el perfil ICC (MPF) y comentarios; se corta en el EOI de la imagen
 *    principal (lo que viene detrás: imágenes MPF con sus propios EXIF o datos anexados).
 *  - PNG: solo fragmentos de imagen y color (IHDR, PLTE, IDAT, tRNS, gAMA, cHRM, sRGB, iCCP,
 *    sBIT, bKGD, pHYs, cICP, mDCv, cLLi, APNG); fuera texto, eXIf y tIME; nada después de IEND.
 *  - WebP: solo VP8/VP8L/VP8X/ALPH/ANIM/ANMF/ICCP; fuera EXIF/XMP; nada fuera del RIFF.
 * La ORIENTACIÓN sí se conserva (si no es 1) en un EXIF mínimo que solo la contiene: sin ella
 * una foto de teléfono se vería girada. null = estructura inválida (se rechaza el archivo).
 */

const enc = new TextEncoder()
const ascii = (b: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...b.subarray(from, Math.min(to, b.length)))

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/** Orientación (1–8) de un bloque TIFF/EXIF; 1 si no la trae o no se puede leer. */
export function exifOrientation(tiff: Uint8Array): number {
  const t = ascii(tiff, 0, 6) === 'Exif\0\0' ? tiff.subarray(6) : tiff
  if (t.length < 8) return 1
  const le = ascii(t, 0, 2) === 'II'
  if (!le && ascii(t, 0, 2) !== 'MM') return 1
  const v = new DataView(t.buffer, t.byteOffset, t.byteLength)
  const ifd = v.getUint32(4, le)
  if (ifd + 2 > t.length) return 1
  const n = v.getUint16(ifd, le)
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12
    if (e + 12 > t.length) break
    if (v.getUint16(e, le) === 0x0112) {
      const o = v.getUint16(e + 8, le)
      return o >= 1 && o <= 8 ? o : 1
    }
  }
  return 1
}

/** TIFF mínimo (little-endian) con UNA entrada: Orientation. 26 bytes. */
export function minimalExif(orientation: number): Uint8Array {
  const t = new Uint8Array(26)
  const v = new DataView(t.buffer)
  t.set(enc.encode('II*\0'), 0)
  v.setUint32(4, 8, true)
  v.setUint16(8, 1, true)
  v.setUint16(10, 0x0112, true) // Orientation
  v.setUint16(12, 3, true) // SHORT
  v.setUint32(14, 1, true)
  v.setUint16(18, orientation, true)
  v.setUint32(22, 0, true) // sin más IFD
  return t
}

// ------------------------------------------------------------------ JPEG

/** Fin de los datos comprimidos que empiezan en `at`: posición del siguiente marcador. */
function scanEntropy(b: Uint8Array, at: number): number {
  let i = at
  while (i + 1 < b.length) {
    if (b[i] !== 0xff) {
      i++
      continue
    }
    const next = b[i + 1] as number
    // 00 = byte relleno, D0–D7 = reinicio, FF = relleno de marcador: siguen los datos.
    if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) i += 2
    else if (next === 0xff) i++
    else return i
  }
  return b.length
}

function stripJpeg(b: Uint8Array): Uint8Array | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null
  const parts: Uint8Array[] = [b.subarray(0, 2)]
  let orientation = 1
  let i = 2
  while (i + 2 <= b.length) {
    if (b[i] !== 0xff) return null
    const marker = b[i + 1] as number
    if (marker === 0xff) {
      i++
      continue
    }
    if (marker === 0xd9) {
      parts.push(b.subarray(i, i + 2))
      return withJpegOrientation(parts, orientation)
    }
    const len = ((b[i + 2] as number) << 8) | (b[i + 3] as number)
    const end = i + 2 + len
    if (len < 2 || end > b.length) return null
    const seg = b.subarray(i, end)
    const id = ascii(b, i + 4, i + 16)
    if (marker === 0xe1) {
      if (id.startsWith('Exif\0')) orientation = exifOrientation(b.subarray(i + 4, end))
    } else if (marker === 0xe2) {
      if (id.startsWith('ICC_PROFILE')) parts.push(seg)
    } else if (marker === 0xfe || (marker >= 0xe3 && marker <= 0xef)) {
      // Comentarios, IPTC/Photoshop (APP13) y demás APPn: fuera. APP0 (JFIF) y APP14 (Adobe,
      // transformación de color) se conservan: cambian cómo se decodifica.
    } else {
      parts.push(seg)
    }
    i = end
    if (marker === 0xda) {
      // Inicio de barrido: siguen datos comprimidos hasta el próximo marcador.
      const stop = scanEntropy(b, i)
      parts.push(b.subarray(i, stop))
      // Sin EOI (archivo cortado que los navegadores igual pintan): se cierra aquí.
      if (stop >= b.length - 1) {
        parts.push(new Uint8Array([0xff, 0xd9]))
        return withJpegOrientation(parts, orientation)
      }
      i = stop
    }
  }
  return null
}

function withJpegOrientation(parts: Uint8Array[], orientation: number): Uint8Array {
  if (orientation === 1) return concat(parts)
  const tiff = minimalExif(orientation)
  const len = 2 + 6 + tiff.length
  const app1 = concat([
    new Uint8Array([0xff, 0xe1, len >> 8, len & 0xff]),
    enc.encode('Exif\0\0'),
    tiff,
  ])
  // Justo después de SOI (y de APP0 si lo hay).
  const [soi, ...rest] = parts
  const app0 = rest[0]?.[1] === 0xe0 ? [rest.shift() as Uint8Array] : []
  return concat([soi as Uint8Array, ...app0, app1, ...rest])
}

// ------------------------------------------------------------------ PNG

const PNG_KEEP = new Set([
  'IHDR',
  'PLTE',
  'IDAT',
  'IEND',
  'tRNS',
  'gAMA',
  'cHRM',
  'sRGB',
  'iCCP',
  'sBIT',
  'bKGD',
  'pHYs',
  'cICP',
  'mDCv',
  'cLLi',
  'acTL',
  'fcTL',
  'fdAT',
])

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  const v = new DataView(out.buffer)
  v.setUint32(0, data.length)
  out.set(enc.encode(type), 4)
  out.set(data, 8)
  v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)) >>> 0)
  return out
}

function stripPng(b: Uint8Array): Uint8Array | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const parts: Uint8Array[] = [b.subarray(0, 8)]
  let orientation = 1
  let i = 8
  while (i + 12 <= b.length) {
    const len = v.getUint32(i)
    const type = ascii(b, i + 4, i + 8)
    const end = i + 12 + len
    if (end > b.length) return null
    if (type === 'eXIf') orientation = exifOrientation(b.subarray(i + 8, i + 8 + len))
    if (PNG_KEEP.has(type)) {
      if (type === 'IEND') {
        if (orientation !== 1) parts.push(pngChunk('eXIf', minimalExif(orientation)))
        parts.push(b.subarray(i, end))
        return concat(parts)
      }
      parts.push(b.subarray(i, end))
    }
    i = end
  }
  return null
}

// ------------------------------------------------------------------ WebP

const WEBP_KEEP = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF', 'ICCP'])
const VP8X_EXIF = 0x08
const VP8X_XMP = 0x04

function stripWebp(b: Uint8Array): Uint8Array | null {
  if (b.length < 20) return null
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const riffEnd = 8 + v.getUint32(4, true)
  if (riffEnd > b.length) return null
  const chunks: Uint8Array[] = []
  let orientation = 1
  let i = 12
  while (i + 8 <= riffEnd) {
    const type = ascii(b, i, i + 4)
    const len = v.getUint32(i + 4, true)
    const end = i + 8 + len + (len % 2)
    if (i + 8 + len > riffEnd) return null
    if (type === 'EXIF') orientation = exifOrientation(b.subarray(i + 8, i + 8 + len))
    if (WEBP_KEEP.has(type)) chunks.push(b.slice(i, Math.min(end, riffEnd)))
    i = end
  }
  const vp8x = chunks.find((c) => ascii(c, 0, 4) === 'VP8X')
  if (vp8x && vp8x.length >= 9) {
    vp8x[8] = ((vp8x[8] as number) & ~(VP8X_EXIF | VP8X_XMP)) | (orientation !== 1 ? VP8X_EXIF : 0)
    if (orientation !== 1) {
      const tiff = minimalExif(orientation)
      const head = new Uint8Array(8)
      head.set(enc.encode('EXIF'), 0)
      new DataView(head.buffer).setUint32(4, tiff.length, true)
      chunks.push(concat([head, tiff]))
    }
  }
  const body = concat(chunks)
  const head = new Uint8Array(12)
  head.set(enc.encode('RIFF'), 0)
  new DataView(head.buffer).setUint32(4, body.length + 4, true)
  head.set(enc.encode('WEBP'), 8)
  return concat([head, body])
}

/**
 * Imagen sin metadatos (solo la orientación, si no es 1) y sin nada después de su final.
 * Formatos sin reescritura (GIF, HEIC…) se devuelven igual. null = estructura inválida.
 */
export function stripImageMetadata(bytes: Uint8Array, mime: string): Uint8Array | null {
  switch (mime) {
    case 'image/jpeg':
      return stripJpeg(bytes)
    case 'image/png':
      return stripPng(bytes)
    case 'image/webp':
      return stripWebp(bytes)
    default:
      return bytes
  }
}
