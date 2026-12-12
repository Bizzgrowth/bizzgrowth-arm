import { crc32 } from 'node:zlib'

/*
 * Generadores de imágenes DIMINUTAS para las pruebas: bytes generados aquí mismo, sin
 * archivos binarios en el repositorio. Los datos personales son ficticios ("PruebaT99",
 * "Dato Personal", GPS 4.8611 N 74.0328 W) y sirven para comprobar que la salida no los trae.
 */

const enc = new TextEncoder()

export function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/** Marcadores que NO deben aparecer en ninguna salida. */
export const PERSONAL_MARKERS = ['PruebaT99', 'Dato Personal']

/**
 * EXIF (TIFF little-endian) con Orientation, Make, Artist y un IFD de GPS (latitud/longitud).
 */
export function exifWithGps(orientation = 6): Uint8Array {
  const make = enc.encode('PruebaT99\0')
  const artist = enc.encode('Dato Personal\0')
  // Disposición: cabecera (8) | IFD0 (2 + 4·12 + 4 = 54) | GPS IFD (2 + 4·12 + 4 = 54) | datos.
  const ifd0 = 8
  const gps = ifd0 + 54
  const data = gps + 54
  const makeAt = data
  const artistAt = makeAt + make.length
  const latAt = artistAt + artist.length
  const lonAt = latAt + 24
  const total = lonAt + 24
  const b = new Uint8Array(total)
  const v = new DataView(b.buffer)
  b.set(enc.encode('II*\0'), 0)
  v.setUint32(4, ifd0, true)
  const entry = (at: number, tag: number, type: number, count: number, value: number) => {
    v.setUint16(at, tag, true)
    v.setUint16(at + 2, type, true)
    v.setUint32(at + 4, count, true)
    if (type === 3 && count === 1) v.setUint16(at + 8, value, true)
    else v.setUint32(at + 8, value, true)
  }
  v.setUint16(ifd0, 4, true)
  entry(ifd0 + 2, 0x010f, 2, make.length, makeAt) // Make
  entry(ifd0 + 14, 0x0112, 3, 1, orientation) // Orientation
  entry(ifd0 + 26, 0x013b, 2, artist.length, artistAt) // Artist
  entry(ifd0 + 38, 0x8825, 4, 1, gps) // GPSInfo
  v.setUint32(ifd0 + 50, 0, true)
  v.setUint16(gps, 4, true)
  entry(gps + 2, 0x0001, 2, 2, 0x4e) // GPSLatitudeRef 'N'
  entry(gps + 14, 0x0002, 5, 3, latAt) // GPSLatitude
  entry(gps + 26, 0x0003, 2, 2, 0x57) // GPSLongitudeRef 'W'
  entry(gps + 38, 0x0004, 5, 3, lonAt) // GPSLongitude
  v.setUint32(gps + 50, 0, true)
  b.set(make, makeAt)
  b.set(artist, artistAt)
  const rationals = (at: number, values: [number, number][]) =>
    values.forEach(([n, d], i) => {
      v.setUint32(at + i * 8, n, true)
      v.setUint32(at + i * 8 + 4, d, true)
    })
  rationals(latAt, [
    [4, 1],
    [51, 1],
    [3996, 100],
  ])
  rationals(lonAt, [
    [74, 1],
    [1, 1],
    [5808, 100],
  ])
  return b
}

/** Inserta un APP1 EXIF (y un comentario COM) justo después del SOI de un JPEG. */
export function jpegWithExif(jpeg: Uint8Array, tiff: Uint8Array, comment?: string): Uint8Array {
  const app1Len = 2 + 6 + tiff.length
  const app1 = concat([
    new Uint8Array([0xff, 0xe1, app1Len >> 8, app1Len & 0xff]),
    enc.encode('Exif\0\0'),
    tiff,
  ])
  const com = comment
    ? concat([
        new Uint8Array([0xff, 0xfe, (comment.length + 2) >> 8, (comment.length + 2) & 0xff]),
        enc.encode(comment),
      ])
    : new Uint8Array()
  return concat([jpeg.subarray(0, 2), app1, com, jpeg.subarray(2)])
}

export function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  const v = new DataView(out.buffer)
  v.setUint32(0, data.length)
  out.set(enc.encode(type), 4)
  out.set(data, 8)
  v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)) >>> 0)
  return out
}

/** Inserta fragmentos PNG justo después de IHDR. */
export function pngWithChunks(png: Uint8Array, chunks: Uint8Array[]): Uint8Array {
  const ihdrEnd = 8 + 12 + 13
  return concat([png.subarray(0, ihdrEnd), ...chunks, png.subarray(ihdrEnd)])
}

/** PNG RGB de `w × h` sin comprimir (bloques deflate "stored"): sus bytes se leen tal cual. */
export function storedPng(w: number, h: number, pixel: (x: number, y: number) => number[]) {
  const raw: number[] = []
  for (let y = 0; y < h; y++) {
    raw.push(0)
    for (let x = 0; x < w; x++) raw.push(...pixel(x, y))
  }
  const data = Uint8Array.from(raw)
  // zlib: cabecera + un bloque "stored" (≤ 65 535 bytes) + Adler-32.
  const block = new Uint8Array(5 + data.length)
  block[0] = 1
  new DataView(block.buffer).setUint16(1, data.length, true)
  new DataView(block.buffer).setUint16(3, ~data.length & 0xffff, true)
  block.set(data, 5)
  let a = 1
  let s = 0
  for (const x of data) {
    a = (a + x) % 65521
    s = (s + a) % 65521
  }
  const adler = new Uint8Array(4)
  new DataView(adler.buffer).setUint32(0, ((s << 16) | a) >>> 0)
  const ihdr = new Uint8Array(13)
  const iv = new DataView(ihdr.buffer)
  iv.setUint32(0, w)
  iv.setUint32(4, h)
  ihdr[8] = 8
  ihdr[9] = 2
  return concat([
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', concat([new Uint8Array([0x78, 0x01]), block, adler])),
    pngChunk('IEND', new Uint8Array()),
  ])
}

/** BMP de 24 bits (BITMAPINFOHEADER), de abajo arriba, con su degradado. */
export function bmp24(w: number, h: number, pixel: (x: number, y: number) => number[]) {
  const row = Math.ceil((w * 3) / 4) * 4
  const size = 54 + row * h
  const b = new Uint8Array(size)
  const v = new DataView(b.buffer)
  b[0] = 0x42
  b[1] = 0x4d
  v.setUint32(2, size, true)
  v.setUint32(10, 54, true)
  v.setUint32(14, 40, true)
  v.setInt32(18, w, true)
  v.setInt32(22, h, true)
  v.setUint16(26, 1, true)
  v.setUint16(28, 24, true)
  v.setUint32(34, row * h, true)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r = 0, g = 0, bl = 0] = pixel(x, h - 1 - y)
      const at = 54 + y * row + x * 3
      b[at] = bl
      b[at + 1] = g
      b[at + 2] = r
    }
  }
  return b
}

/** Cabecera BMP que DICE medir `w × h` (sin píxeles): bomba de descompresión. */
export function bmpHeaderOnly(w: number, h: number): Uint8Array {
  const b = bmp24(1, 1, () => [0, 0, 0])
  const v = new DataView(b.buffer)
  v.setInt32(18, w, true)
  v.setInt32(22, h, true)
  return b
}

/** TIFF de 8 bits en gris que DICE medir `w × h` con una sola tira diminuta: bomba. */
export function tiffHeaderOnly(w: number, h: number): Uint8Array {
  const entries: [number, number, number, number][] = [
    [256, 4, 1, w], // ImageWidth
    [257, 4, 1, h], // ImageLength
    [258, 3, 1, 8], // BitsPerSample
    [259, 3, 1, 1], // Compression: ninguna
    [262, 3, 1, 1], // Photometric: negro = 0
    [273, 4, 1, 0], // StripOffsets (se completa abajo)
    [277, 3, 1, 1], // SamplesPerPixel
    [278, 4, 1, h], // RowsPerStrip
    [279, 4, 1, 16], // StripByteCounts
  ]
  const ifdSize = 2 + entries.length * 12 + 4
  const stripAt = 8 + ifdSize
  const b = new Uint8Array(stripAt + 16)
  const v = new DataView(b.buffer)
  b.set(enc.encode('II*\0'), 0)
  v.setUint32(4, 8, true)
  v.setUint16(8, entries.length, true)
  entries.forEach(([tag, type, count, value], i) => {
    const at = 10 + i * 12
    v.setUint16(at, tag, true)
    v.setUint16(at + 2, type, true)
    v.setUint32(at + 4, count, true)
    const val = tag === 273 ? stripAt : value
    if (type === 3) v.setUint16(at + 8, val, true)
    else v.setUint32(at + 8, val, true)
  })
  return b
}

/** Degradado de prueba (no es una foto de nadie). */
export const gradient = (w: number, h: number) => (x: number, y: number) => [
  Math.round((x / Math.max(1, w - 1)) * 255),
  Math.round((y / Math.max(1, h - 1)) * 255),
  128,
]

/** PPM binario (P6): lo convierte `vips` en la prueba a JPEG/PNG/TIFF. */
export function ppm(w: number, h: number, pixel: (x: number, y: number) => number[]) {
  const head = enc.encode(`P6\n${w} ${h}\n255\n`)
  const body = new Uint8Array(w * h * 3)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) body.set(pixel(x, y).slice(0, 3), (y * w + x) * 3)
  return concat([head, body])
}
