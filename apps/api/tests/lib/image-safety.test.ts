import { describe, expect, it } from 'vitest'
import { exifOrientation, minimalExif, stripImageMetadata } from '../../src/lib/image-metadata'
import { hiddenPayloadOf, safeStoredImage } from '../../src/lib/image-safety'
import {
  concat,
  exifWithGps,
  gradient,
  jpegWithExif,
  PERSONAL_MARKERS,
  pngChunk,
  pngWithChunks,
  storedPng,
} from '../support/image-builders'

/*
 * imágenes que se guardan TAL CUAL (logo, avatar, adjuntos de escalaciones). Sin libvips:
 * se reescribe el contenedor (sin metadatos, sin nada tras el final) y se rechaza lo que esconda
 * HTML/JS/ZIP/PDF.
 */

const enc = new TextEncoder()
const latin1 = (b: Uint8Array) => Buffer.from(b).toString('latin1')

/** JPEG mínimo bien formado: SOI, APP0 JFIF, DQT, SOF0 1×1, DHT, SOS + datos, EOI. */
const JPEG = Uint8Array.from(
  Buffer.from(
    '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AN//Z',
    'base64',
  ),
)
const PNG = storedPng(4, 3, gradient(4, 3))

/** WebP extendido (VP8X) con EXIF y XMP alrededor de un VP8L de 1×1. */
function webpWithMetadata(): Uint8Array {
  const chunk = (type: string, data: Uint8Array) => {
    const head = new Uint8Array(8)
    head.set(enc.encode(type), 0)
    new DataView(head.buffer).setUint32(4, data.length, true)
    return concat([head, data, data.length % 2 ? new Uint8Array(1) : new Uint8Array()])
  }
  const vp8x = new Uint8Array(10)
  vp8x[0] = 0x08 | 0x04 // EXIF + XMP
  const vp8l = Uint8Array.from([0x2f, 0, 0, 0, 0x00, 0x07, 0x10, 0x11, 0x11, 0x88, 0x88, 0x08])
  const body = concat([
    chunk('VP8X', vp8x),
    chunk('VP8L', vp8l),
    chunk('EXIF', exifWithGps(6)),
    chunk('XMP ', enc.encode('<x:xmpmeta>Dato Personal</x:xmpmeta>')),
  ])
  const head = new Uint8Array(12)
  head.set(enc.encode('RIFF'), 0)
  new DataView(head.buffer).setUint32(4, body.length + 4, true)
  head.set(enc.encode('WEBP'), 8)
  return concat([head, body])
}

describe('stripImageMetadata', () => {
  it('JPEG: fuera EXIF (GPS, marca, autor) y comentarios; conserva SOLO la orientación', () => {
    const dirty = jpegWithExif(JPEG, exifWithGps(6), 'Dato Personal en un comentario')
    expect(latin1(dirty)).toContain('PruebaT99')
    const clean = stripImageMetadata(dirty, 'image/jpeg') as Uint8Array
    for (const m of PERSONAL_MARKERS) expect(latin1(clean)).not.toContain(m)
    // Orientación 6 en un EXIF mínimo (26 bytes de TIFF) para que no se vea girada.
    const app1 = latin1(clean).indexOf('Exif\0\0')
    expect(app1).toBeGreaterThan(0)
    expect(exifOrientation(clean.subarray(app1))).toBe(6)
    // Sin EXIF de entrada → ninguno de salida; y es idéntica (no hay nada que quitar).
    expect(stripImageMetadata(JPEG, 'image/jpeg')).toEqual(JPEG)
  })

  it('JPEG: lo anexado después del EOI (ZIP/HTML) se corta', () => {
    const polyglot = concat([JPEG, enc.encode('<html><script>x</script>PK\x05\x06')])
    const clean = stripImageMetadata(polyglot, 'image/jpeg') as Uint8Array
    expect(clean).toEqual(JPEG)
    expect(clean.at(-2)).toBe(0xff)
    expect(clean.at(-1)).toBe(0xd9)
  })

  it('PNG: fuera tEXt/iTXt/eXIf/tIME y lo que venga tras IEND; orientación en un eXIf mínimo', () => {
    const dirty = concat([
      pngWithChunks(PNG, [
        pngChunk('tEXt', enc.encode('Author\0Dato Personal')),
        pngChunk('eXIf', exifWithGps(3)),
        pngChunk('tIME', new Uint8Array(7)),
      ]),
      enc.encode('PK\x05\x06 resto de un zip'),
    ])
    const clean = stripImageMetadata(dirty, 'image/png') as Uint8Array
    const text = latin1(clean)
    for (const m of PERSONAL_MARKERS) expect(text).not.toContain(m)
    expect(text).not.toContain('tEXt')
    expect(text).not.toContain('tIME')
    expect(text.endsWith('IEND\xaeB`\x82')).toBe(true)
    const at = text.indexOf('eXIf')
    expect(exifOrientation(clean.subarray(at + 4))).toBe(3)
    expect(stripImageMetadata(PNG, 'image/png')).toEqual(PNG)
  })

  it('WebP: fuera EXIF/XMP, banderas de VP8X al día y tamaño RIFF correcto', () => {
    const clean = stripImageMetadata(webpWithMetadata(), 'image/webp') as Uint8Array
    const text = latin1(clean)
    for (const m of PERSONAL_MARKERS) expect(text).not.toContain(m)
    expect(text).not.toContain('XMP ')
    const v = new DataView(clean.buffer, clean.byteOffset, clean.byteLength)
    expect(v.getUint32(4, true)).toBe(clean.length - 8)
    // Queda la bandera EXIF (orientación 6 en el EXIF mínimo), no la de XMP.
    expect((clean[20] as number) & 0x0c).toBe(0x08)
    expect(exifOrientation(clean.subarray(text.indexOf('EXIF') + 8))).toBe(6)
  })

  it('estructura inválida → null (se rechaza)', () => {
    expect(
      stripImageMetadata(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), 'image/jpeg'),
    ).toBe(null)
    expect(stripImageMetadata(PNG.subarray(0, 20), 'image/png')).toBeNull()
    expect(minimalExif(8)).toHaveLength(26)
  })
})

describe('políglotas (imagen + HTML/JS/ZIP/PDF)', () => {
  it('lo escondido en metadatos o tras el final se NEUTRALIZA (se quita) y la imagen se guarda', () => {
    const viaMeta = pngWithChunks(PNG, [
      pngChunk('tEXt', enc.encode('Comment\0<script>fetch("//x")</script>')),
    ])
    const viaTail = concat([PNG, enc.encode('<!doctype html><html><body onload=alert(1)>')])
    for (const dirty of [viaMeta, viaTail]) {
      const out = safeStoredImage(dirty, 'image/png')
      expect(latin1(out)).not.toMatch(/script|doctype|onload/i)
      expect(out).toEqual(PNG)
    }
    const zipTail = concat([JPEG, enc.encode('PK\x03\x04...PK\x05\x06\0\0\0\0')])
    expect(safeStoredImage(zipTail, 'image/jpeg')).toEqual(JPEG)
  })

  it('lo escondido DENTRO de los píxeles (PNG sin comprimir) se RECHAZA', () => {
    const payload = [...enc.encode('<script>alert(document.cookie)</script>')]
    const evil = storedPng(payload.length / 3 + 1, 1, (x) => payload.slice(x * 3, x * 3 + 3))
    expect(latin1(evil)).toContain('<script>')
    expect(hiddenPayloadOf(evil)).toBe('html')
    expect(() => safeStoredImage(evil, 'image/png')).toThrow(/datos que no son de imagen/)
  })

  it('detecta HTML, SVG, PHP, PDF y ZIP; no confunde datos binarios normales', () => {
    const cases: [string, string][] = [
      ['GIF89a<html><body>', 'html'],
      ['GIF89a<svg xmlns="http://www.w3.org/2000/svg">', 'html'],
      ['GIF89a<?php echo 1; ?>', 'html'],
      ['GIF89a javascript:alert(1)', 'html'],
      ['GIF89a\n%PDF-1.4 obj', 'pdf'],
      ['GIF89a....PK\x05\x06', 'zip'],
    ]
    for (const [text, kind] of cases) expect(hiddenPayloadOf(enc.encode(text)), text).toBe(kind)
    const noise = Uint8Array.from({ length: 200_000 }, (_, i) => (i * 2654435761) >>> 24)
    expect(hiddenPayloadOf(noise)).toBeNull()
    expect(hiddenPayloadOf(PNG)).toBeNull()
    expect(hiddenPayloadOf(JPEG)).toBeNull()
  })

  it('estructura dañada → 415 claro', () => {
    expect(() => safeStoredImage(PNG.subarray(0, 30), 'image/png')).toThrow(/dañada/)
  })
})
