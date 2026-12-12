import { describe, expect, it } from 'vitest'
import { cardPhotoOf, galleryThumbsOf } from '../../../src/modules/property-media/card-photos'

const v = (w: number) => ({ url: `/m/${w}.webp`, width: w, height: w })

describe('fotos livianas de las tarjetas', () => {
  it('solo versiones ≤ 960 px; respaldo = miniatura o la primera ≥ 480', () => {
    expect(
      cardPhotoOf({ thumbUrl: '/m/thumb.webp', variants: [v(2560), v(320), v(960), v(1280)] }),
    ).toEqual({ url: '/m/thumb.webp', variants: [v(320), v(960)] })
    expect(cardPhotoOf({ thumbUrl: null, variants: [v(320), v(640)] })?.url).toBe('/m/640.webp')
    expect(cardPhotoOf({ thumbUrl: null, variants: [v(320)] })?.url).toBe('/m/320.webp')
    // Foto chica sin versiones ≤ 960: la más chica que haya.
    expect(cardPhotoOf({ thumbUrl: null, variants: [v(1280), v(2560)] })?.variants).toEqual([
      v(1280),
    ])
  })

  it('sin versión liviana (heredada, sin aprobar o procesando) no entra', () => {
    expect(cardPhotoOf(undefined)).toBeNull()
    expect(cardPhotoOf({ thumbUrl: null, variants: [] })).toBeNull()
  })

  it('fotos 2.ª a 6.ª en orden, saltando las que no tienen versión liviana', () => {
    const media = new Map(
      ['b', 'c', 'e', 'f', 'g', 'h'].map((k) => [k, { thumbUrl: `/t/${k}`, variants: [v(320)] }]),
    )
    const thumbs = galleryThumbsOf(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'], media)
    expect(thumbs.map((x) => x.url)).toEqual(['/t/b', '/t/c', '/t/e', '/t/f'])
    expect(galleryThumbsOf(['a'], media)).toEqual([])
  })
})
