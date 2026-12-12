import { describe, expect, it } from 'vitest'
import { safeFileName } from '../../../src/lib/file-name'
import { realMediaType } from '../../../src/modules/property-media/real-type'
import { bmp24, gradient, storedPng } from '../../support/image-builders'
import { AVIF_96x64_GPS, fromBase64, HEIC_96x64_GPS } from '../../support/media-fixtures'

/*
 * el tipo que se guarda lo decide la FIRMA del contenido, nunca la extensión ni el tipo
 * que mandó el navegador (extensión mentirosa → se corrige si es otra foto admitida; si no es
 * una foto, se rechaza con un mensaje claro).
 */

const enc = new TextEncoder()
const PNG = storedPng(2, 2, gradient(2, 2))

describe('realMediaType', () => {
  it('foto: el MIME guardado es el de la firma (PNG llamada .jpg → image/png)', () => {
    expect(realMediaType(PNG, 'image', 'image/jpeg')).toEqual({ ok: true, mime: 'image/png' })
    expect(realMediaType(fromBase64(HEIC_96x64_GPS), 'image', 'image/jpeg')).toEqual({
      ok: true,
      mime: 'image/heic',
    })
    expect(realMediaType(fromBase64(AVIF_96x64_GPS), 'image', 'image/heic')).toEqual({
      ok: true,
      mime: 'image/avif',
    })
    expect(realMediaType(bmp24(2, 2, gradient(2, 2)), 'image', 'image/bmp')).toEqual({
      ok: true,
      mime: 'image/bmp',
    })
  })

  it('foto: HTML, SVG, PDF, ZIP o ejecutable con nombre de foto → rechazo en español', () => {
    for (const text of ['<html><script>x</script>', '<svg/>', '%PDF-1.7', 'PK\x03\x04', 'MZ']) {
      const r = realMediaType(enc.encode(text.padEnd(64, ' ')), 'image', 'image/jpeg')
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.message).toMatch(/no es una foto válida.*HEIC/)
    }
  })

  it('formatos reconocidos que no se admiten lo dicen (JPEG XL)', () => {
    const jxl = Uint8Array.from([0xff, 0x0a, ...new Array(62).fill(0)])
    const r = realMediaType(jxl, 'image', 'image/jxl')
    expect(r).toEqual({ ok: false, message: expect.stringMatching(/JPEG XL no es compatible/) })
  })

  it('video: debe ser un contenedor de video del tipo declarado, nunca una foto', () => {
    const mp4 = Uint8Array.from([
      0,
      0,
      0,
      0x18,
      ...enc.encode('ftypisom'),
      ...new Array(52).fill(0),
    ])
    expect(realMediaType(mp4, 'video', 'video/mp4')).toEqual({ ok: true, mime: 'video/mp4' })
    expect(realMediaType(fromBase64(HEIC_96x64_GPS), 'video', 'video/mp4').ok).toBe(false)
    expect(realMediaType(enc.encode('<html>'.padEnd(64)), 'video', 'video/mp4').ok).toBe(false)
  })
})

describe('safeFileName: el nombre que manda el cliente solo se muestra', () => {
  it('quita rutas, control, saltos de línea y caracteres invisibles de dirección', () => {
    expect(safeFileName('../../etc/passwd')).toBe('passwd')
    expect(safeFileName('C:\\fakepath\\IMG_2025.HEIC')).toBe('IMG_2025.HEIC')
    expect(safeFileName('foto\r\nSet-Cookie: x=1.jpg')).toBe('fotoSet-Cookie: x=1.jpg')
    expect(safeFileName('a\u0000b.png')).toBe('ab.png')
    // "fotogpj.exe" con U+202E se ve como "fotoexe.jpg": se quita el carácter.
    expect(safeFileName('foto\u202Egpj.exe')).toBe('fotogpj.exe')
    expect(safeFileName('  sala   comedor .jpg ')).toBe('sala comedor .jpg')
    expect(safeFileName('..')).toBeNull()
    expect(safeFileName('')).toBeNull()
    expect(safeFileName(null)).toBeNull()
    expect(safeFileName(`${'a'.repeat(300)}.jpg`)).toHaveLength(255)
  })
})
