import { afterEach, describe, expect, it } from 'vitest'
import {
  photoSources,
  previewOf,
  stripSource,
} from '../../../../src/components/ui/lightbox/sources'

const base = '/media/t/p/f'
const variants = [320, 480, 640, 960, 1280].map((w) => ({
  url: `${base}/image-${w}.webp`,
  width: w,
  height: Math.round((w * 4) / 3),
}))
variants.push({ url: `${base}/image.webp`, width: 1920, height: 2560 })
const SRC = `${base}/image.webp`

afterEach(() => {
  document.body.innerHTML = ''
})

describe('fuentes del visor', () => {
  it('sin tope de red: todas las versiones y el original de respaldo', () => {
    const s = photoSources(SRC, variants, undefined)
    expect(s.src).toBe(SRC)
    expect(s.srcSet).toContain('image.webp 1920w')
  })

  it('con tope (3G): nada por encima de 960 px, tampoco el respaldo', () => {
    const s = photoSources(SRC, variants, 960)
    expect(s.src).toBe(`${base}/image-960.webp`)
    expect(s.srcSet).toContain('image-960.webp 960w')
    expect(s.srcSet).not.toMatch(/1280w|1920w/)
  })

  it('sin versiones: la URL tal cual', () => {
    expect(photoSources('/x.webp', undefined, 960)).toEqual({ src: '/x.webp' })
  })

  it('la tira usa la versión más liviana (o la miniatura si no hay versiones)', () => {
    expect(stripSource(SRC, variants, `${base}/thumb.webp`)).toBe(`${base}/image-320.webp`)
    expect(stripSource('/x.webp', undefined, '/x-thumb.webp')).toBe('/x-thumb.webp')
    expect(stripSource('/x.webp', undefined, null)).toBe('/x.webp')
  })

  it('vista previa: la versión más grande ya pintada en la página', () => {
    for (const [w, url] of [
      [320, `${base}/image-320.webp`],
      [640, `${base}/image-640.webp`],
    ] as const) {
      const img = document.createElement('img')
      Object.defineProperties(img, {
        complete: { value: true },
        naturalWidth: { value: w },
        currentSrc: { value: new URL(url, document.baseURI).href },
      })
      document.body.append(img)
    }
    expect(previewOf(SRC, variants, null)).toBe(
      new URL(`${base}/image-640.webp`, document.baseURI).href,
    )
  })

  it('vista previa sin nada en la página: la versión más liviana; sin versiones ni miniatura, ninguna', () => {
    expect(previewOf(SRC, variants, null)).toBe(`${base}/image-320.webp`)
    expect(previewOf('/x.webp', undefined, '/x-thumb.webp')).toBe('/x-thumb.webp')
    expect(previewOf('/x.webp', undefined, null)).toBeUndefined()
  })
})
