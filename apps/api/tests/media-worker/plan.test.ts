import { describe, expect, it } from 'vitest'
import {
  displayDimensions,
  fitWithin,
  hlsRenditions,
  isHdr,
  planWhatsapp,
  posterSecond,
  progressFraction,
  scaledHeight,
  variantWidths,
  WHATSAPP_TARGET_BYTES,
} from '../../src/media-worker/plan'

describe('fitWithin (≤ 1080p sin agrandar, lados pares)', () => {
  it('reduce 4K horizontal y vertical', () => {
    expect(fitWithin({ width: 3840, height: 2160 }, 1920, 1080)).toEqual({
      width: 1920,
      height: 1080,
    })
    expect(fitWithin({ width: 2160, height: 3840 }, 1920, 1080)).toEqual({
      width: 1080,
      height: 1920,
    })
  })
  it('no agranda y redondea a pares', () => {
    expect(fitWithin({ width: 640, height: 360 }, 1920, 1080)).toEqual({ width: 640, height: 360 })
    expect(fitWithin({ width: 721, height: 405 }, 1920, 1080)).toEqual({ width: 722, height: 406 })
  })
  it('proporciones extremas respetan ambos topes', () => {
    const r = fitWithin({ width: 4000, height: 1000 }, 1920, 1080)
    expect(r.width).toBeLessThanOrEqual(1920)
    expect(r.height).toBe(480)
  })
})

describe('displayDimensions', () => {
  it('intercambia ancho y alto con rotación de 90/270/-90', () => {
    expect(displayDimensions({ width: 1920, height: 1080 }, 90)).toEqual({
      width: 1080,
      height: 1920,
    })
    expect(displayDimensions({ width: 1920, height: 1080 }, -90)).toEqual({
      width: 1080,
      height: 1920,
    })
    expect(displayDimensions({ width: 1920, height: 1080 }, 180)).toEqual({
      width: 1920,
      height: 1080,
    })
  })
})

describe('planWhatsapp (≤ 16 MB)', () => {
  const src = { width: 1920, height: 1080 }
  it('videos cortos: más resolución; el total cabe en el tope', () => {
    const p = planWhatsapp(src, 30, true)
    expect(p).not.toBeNull()
    expect(p?.height).toBe(720)
    const bytes = (((p?.videoKbps ?? 0) + (p?.audioKbps ?? 0)) * 1000 * 30) / 8
    expect(bytes).toBeLessThan(WHATSAPP_TARGET_BYTES)
  })
  it('videos largos bajan resolución y, si no cabe con calidad mínima, null (enlace)', () => {
    expect(planWhatsapp(src, 200, true)?.height).toBe(360)
    expect(planWhatsapp(src, 20 * 60, true)).toBeNull()
    expect(planWhatsapp(src, 0, true)).toBeNull()
  })
  it('vertical conserva la orientación', () => {
    const p = planWhatsapp({ width: 1080, height: 1920 }, 30, false)
    expect(p?.width).toBe(720)
    expect(p?.audioKbps).toBe(0)
  })
})

describe('progreso y póster', () => {
  it('lee out_time_us de ffmpeg', () => {
    expect(progressFraction('out_time_us=5000000', 10)).toBe(0.5)
    expect(progressFraction('out_time_ms=20000000', 10)).toBe(1)
    expect(progressFraction('frame=10', 10)).toBeNull()
  })
  it('póster en el 10 % (máx. 1,5 s)', () => {
    expect(posterSecond(5)).toBe(0.5)
    expect(posterSecond(120)).toBe(1.5)
    expect(posterSecond(0)).toBe(0)
  })
  it('detecta HDR (HLG/PQ)', () => {
    expect(isHdr('arib-std-b67')).toBe(true)
    expect(isHdr('smpte2084')).toBe(true)
    expect(isHdr('bt709')).toBe(false)
  })
})

describe('variantWidths (versiones por ancho, nunca agrandar)', () => {
  it('solo los anchos menores que la imagen', () => {
    expect(variantWidths(2560)).toEqual([320, 480, 640, 960, 1280])
    expect(variantWidths(1920)).toEqual([320, 480, 640, 960, 1280])
    expect(variantWidths(1280)).toEqual([320, 480, 640, 960])
    expect(variantWidths(600)).toEqual([320, 480])
    expect(variantWidths(300)).toEqual([])
    expect(variantWidths(4000)).toEqual([320, 480, 640, 960, 1280, 2560])
    expect(variantWidths(0)).toEqual([])
  })
  it('alto proporcional', () => {
    expect(scaledHeight({ width: 1920, height: 1280 }, 320)).toBe(213)
    expect(scaledHeight({ width: 1920, height: 2560 }, 640)).toBe(853)
  })
})

describe('hlsRenditions (escalera 360/540/720/1080p sin agrandar)', () => {
  it('1080p horizontal: las cuatro, de menor a mayor', () => {
    expect(hlsRenditions({ width: 1920, height: 1080 })).toEqual([
      { width: 640, height: 360, name: '360p', maxKbps: 900, audioKbps: 96 },
      { width: 960, height: 540, name: '540p', maxKbps: 1600, audioKbps: 96 },
      { width: 1280, height: 720, name: '720p', maxKbps: 3000, audioKbps: 128 },
      { width: 1920, height: 1080, name: '1080p', maxKbps: 6000, audioKbps: 128 },
    ])
  })
  it('720p: sin 1080p; vertical conserva la orientación', () => {
    expect(hlsRenditions({ width: 1280, height: 720 }).map((r) => r.name)).toEqual([
      '360p',
      '540p',
      '720p',
    ])
    const vertical = hlsRenditions({ width: 1080, height: 1920 })
    expect(vertical[0]).toMatchObject({ width: 360, height: 640, name: '360p' })
    expect(vertical.at(-1)).toMatchObject({ width: 1080, height: 1920, name: '1080p' })
  })
  it('panorámico y videos más chicos que 360p', () => {
    expect(hlsRenditions({ width: 1920, height: 800 })[0]).toMatchObject({
      width: 864,
      height: 360,
    })
    expect(hlsRenditions({ width: 426, height: 240 })).toEqual([
      { width: 426, height: 240, name: '240p', maxKbps: 900, audioKbps: 96 },
    ])
  })
})
