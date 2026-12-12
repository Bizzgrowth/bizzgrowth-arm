import { describe, expect, it } from 'vitest'
import {
  ftypBrands,
  sniffImageFormat,
  sniffImageMime,
  unsupportedImageFormat,
} from '../src/image-signature'
import {
  detectPropertyMedia,
  PROPERTY_IMAGE_FORMATS_LABEL,
  PROPERTY_MEDIA_ACCEPT,
} from '../src/media-types'

/** Texto ASCII/latin1 a bytes (un byte por carácter). */
const enc = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff)
const bytes = (...parts: (string | number[])[]) =>
  Uint8Array.from(parts.flatMap((p) => (typeof p === 'string' ? [...enc(p)] : p)))
const pad = (b: Uint8Array, n = 64) => {
  const out = new Uint8Array(Math.max(n, b.length))
  out.set(b)
  return out
}
/** Caja ftyp con marca principal y compatibles (tamaño real). */
const ftyp = (major: string, ...compatible: string[]) => {
  const size = 16 + compatible.length * 4
  return pad(bytes([0, 0, 0, size], 'ftyp', major, [0, 0, 0, 0], ...compatible))
}
const bmpHead = (dib: number) => {
  const b = new Uint8Array(64)
  b.set(enc('BM'), 0)
  const v = new DataView(b.buffer)
  v.setUint32(14, dib, true)
  if (dib === 12) v.setUint16(22, 1, true)
  else v.setUint16(26, 1, true)
  return b
}

describe('sniffImageFormat: el formato lo decide la firma', () => {
  it('JPEG, PNG, WebP y GIF', () => {
    expect(sniffImageFormat(bytes([0xff, 0xd8, 0xff, 0xe1]))).toBe('jpeg')
    expect(sniffImageFormat(pad(bytes([0x89], 'PNG', [0x0d, 0x0a, 0x1a, 0x0a])))).toBe('png')
    // Solo "\x89PNG" sin el resto de la firma no basta.
    expect(sniffImageFormat(pad(bytes([0x89], 'PNG')))).toBeNull()
    expect(sniffImageFormat(pad(bytes('RIFF', [1, 0, 0, 0], 'WEBPVP8 ')))).toBe('webp')
    expect(sniffImageFormat(pad(bytes('GIF87a')))).toBe('gif')
    expect(sniffImageFormat(pad(bytes('GIF89a')))).toBe('gif')
  })

  it('HEIC de iPhone, HEIF genérico y AVIF por sus marcas ftyp', () => {
    // Cabecera real de una foto de iPhone 16 Pro Max (marcas heic + mif1 MiHB MiHA heix …).
    expect(
      sniffImageFormat(ftyp('heic', 'mif1', 'MiHB', 'MiHA', 'heix', 'MiHE', 'MiPr', 'miaf')),
    ).toBe('heic')
    expect(sniffImageFormat(ftyp('heix'))).toBe('heic')
    expect(sniffImageFormat(ftyp('hevc'))).toBe('heic')
    expect(sniffImageFormat(ftyp('mif1', 'heic'))).toBe('heic')
    expect(sniffImageFormat(ftyp('msf1', 'hevc'))).toBe('heic')
    expect(sniffImageFormat(ftyp('avif', 'mif1', 'miaf'))).toBe('avif')
    expect(sniffImageFormat(ftyp('avis'))).toBe('avif')
    expect(sniffImageFormat(ftyp('mif1', 'avif', 'miaf'))).toBe('avif')
    // MP4/MOV/3GP no son fotos.
    expect(sniffImageFormat(ftyp('isom', 'mp41'))).toBeNull()
    expect(sniffImageFormat(ftyp('qt  '))).toBeNull()
    expect(ftypBrands(ftyp('heic', 'mif1'))).toEqual({ major: 'heic', compatible: ['mif1'] })
  })

  it('TIFF (Intel, Motorola, BigTIFF) y BMP con cabecera válida', () => {
    expect(sniffImageFormat(pad(bytes('II*', [0, 8, 0, 0, 0])))).toBe('tiff')
    expect(sniffImageFormat(pad(bytes('MM', [0], '*', [0, 0, 0, 8])))).toBe('tiff')
    expect(sniffImageFormat(pad(bytes('II+', [0])))).toBe('tiff')
    for (const dib of [12, 40, 108, 124]) expect(sniffImageFormat(bmpHead(dib))).toBe('bmp')
    // "BM" solo son 2 bytes: un texto que empiece por "BM" no es un BMP.
    expect(sniffImageFormat(pad(enc('BMW serie 3, como nuevo')))).toBeNull()
    expect(sniffImageFormat(bmpHead(41))).toBeNull()
  })

  it('lo demás no es una foto (aunque se llame .jpg)', () => {
    for (const text of [
      '<!DOCTYPE html><html><script>alert(1)</script>',
      '<svg xmlns="http://www.w3.org/2000/svg"/>',
      '%PDF-1.7\n',
      'PK\x03\x04zip',
      '#EXTM3U\n#EXT-X-VERSION:3',
      'MZ\x90\x00ejecutable',
      '<?php system($_GET[c]); ?>',
    ]) {
      expect(sniffImageFormat(pad(enc(text))), text).toBeNull()
    }
    expect(sniffImageFormat(new Uint8Array())).toBeNull()
    expect(sniffImageMime(pad(bytes('GIF89a')))).toBe('image/gif')
    expect(sniffImageMime(ftyp('heic'))).toBe('image/heic')
    expect(sniffImageMime(pad(enc('<html>')))).toBeNull()
  })

  it('reconoce lo que no se admite para decirlo claro: JPEG XL, PSD y RAW', () => {
    expect(unsupportedImageFormat(pad(bytes([0xff, 0x0a])))).toBe('JPEG XL')
    expect(
      unsupportedImageFormat(pad(bytes([0, 0, 0, 12], 'JXL ', [0x0d, 0x0a, 0x87, 0x0a]))),
    ).toBe('JPEG XL')
    expect(sniffImageFormat(pad(bytes([0xff, 0x0a])))).toBeNull()
    expect(unsupportedImageFormat(pad(enc('8BPS')))).toBe('Photoshop (PSD)')
    expect(unsupportedImageFormat(ftyp('crx '))).toBe('RAW de cámara (CR3)')
    const cr2 = pad(bytes('II*', [0, 16, 0, 0, 0], 'CR', [2, 0]))
    expect(sniffImageFormat(cr2)).toBeNull()
    expect(unsupportedImageFormat(cr2)).toBe('RAW de cámara (CR2)')
    expect(unsupportedImageFormat(pad(enc('<html>')))).toBeNull()
  })
})

describe('formatos aceptados para fotos de propiedades', () => {
  it('extensiones y tipos de TIFF, BMP y HEIF (Fujifilm .hif) en accept y en la detección', () => {
    for (const ext of ['.heic', '.heif', '.hif', '.avif', '.tif', '.tiff', '.bmp', '.gif']) {
      expect(PROPERTY_MEDIA_ACCEPT).toContain(ext)
    }
    expect(PROPERTY_MEDIA_ACCEPT).toContain('image/tiff')
    expect(PROPERTY_MEDIA_ACCEPT).not.toContain('.jxl')
    expect(detectPropertyMedia('escaneo.TIF', '')).toEqual({ kind: 'image', mime: 'image/tiff' })
    expect(detectPropertyMedia('plano.bmp', 'image/x-ms-bmp')).toEqual({
      kind: 'image',
      mime: 'image/bmp',
    })
    expect(detectPropertyMedia('foto.jxl', 'image/jxl')).toBeNull()
    expect(PROPERTY_IMAGE_FORMATS_LABEL).toMatch(/HEIC.*TIFF.*BMP/)
  })
})
