import { describe, expect, it } from 'vitest'
import { coverImageOf, imageOf, mediaByUrl, playableVideos } from '@/features/properties/media'
import {
  capVariants,
  IMAGE_SIZES,
  isDataSaver,
  networkImageCap,
  pickVariant,
  responsiveImage,
  smallestVariant,
  srcSetOf,
} from '../../src/lib/responsive-image'

const variants = [
  { url: '/media/seed/variants/casa-640.webp', width: 640, height: 427 },
  { url: '/media/seed/variants/casa-320.webp', width: 320, height: 213 },
  { url: '/media/seed/casa.webp', width: 1280, height: 854 },
]

describe('imágenes por tamaño', () => {
  it('srcset con descriptores de ancho, de menor a mayor', () => {
    expect(srcSetOf(variants)).toBe(
      '/media/seed/variants/casa-320.webp 320w, /media/seed/variants/casa-640.webp 640w, /media/seed/casa.webp 1280w',
    )
    expect(srcSetOf([])).toBeUndefined()
    expect(srcSetOf(undefined)).toBeUndefined()
  })

  it('imagen adaptable: original de respaldo y dimensiones (sin saltos de diseño)', () => {
    expect(responsiveImage('/media/seed/casa.webp', variants)).toEqual({
      src: '/media/seed/casa.webp',
      srcSet: srcSetOf(variants),
      width: 1280,
      height: 854,
    })
  })

  it('versión para usos sin srcset: la menor que cubre el ancho (densidad hasta 2)', () => {
    expect(pickVariant(variants, 300, 1)?.width).toBe(320)
    expect(pickVariant(variants, 300, 2)?.width).toBe(640)
    expect(pickVariant(variants, 300, 3)?.width).toBe(640)
    expect(pickVariant(variants, 2000, 1)?.width).toBe(1280)
    expect(pickVariant([], 300)).toBeNull()
  })

  it('tabla y tarjetas piden versiones chicas', () => {
    expect(IMAGE_SIZES.tableThumb).toBe('48px')
    // En móvil (sin media query que aplique) la tarjeta declara media pantalla: con densidad 2–3
    // el navegador elige la de 640 px, no la de 1280.
    expect(IMAGE_SIZES.card.endsWith(', 50vw')).toBe(true)
  })
})

describe('multimedia de una propiedad', () => {
  const media = [
    {
      url: '/media/seed/casa.webp',
      thumbUrl: '/media/seed/variants/casa-640.webp',
      posterUrl: null,
      width: 1280,
      height: 854,
      variants,
    },
    {
      url: '/media/t/v.mp4',
      kind: 'video' as const,
      status: 'ready' as const,
      thumbUrl: '/media/t/thumb.webp',
      posterUrl: '/media/t/poster.webp',
      hlsUrl: '/media/t/hls-1/master.m3u8',
      width: 1920,
      height: 1080,
      durationMs: 20_000,
      variants: [{ url: '/media/t/poster-320.webp', width: 320, height: 180 }],
    },
  ]

  it('portada con srcset si hay versiones; si no, la miniatura (nunca la foto completa)', () => {
    expect(coverImageOf({ images: ['/media/seed/casa.webp'], media })?.srcSet).toContain('320w')
    expect(
      coverImageOf({
        images: ['/media/x/image.webp'],
        media: [
          {
            url: '/media/x/image.webp',
            thumbUrl: '/media/x/thumb.webp',
            posterUrl: null,
            width: null,
            height: null,
          },
        ],
      }),
    ).toEqual({ src: '/media/x/thumb.webp' })
    expect(coverImageOf({ images: ['https://externa/foto.jpg'] })).toEqual({
      src: 'https://externa/foto.jpg',
    })
    expect(coverImageOf({ images: [] })).toBeNull()
  })

  it('foto del detalle y videos con HLS y póster por anchos', () => {
    const byUrl = mediaByUrl(media)
    expect(imageOf('/media/seed/casa.webp', byUrl).width).toBe(1280)
    expect(imageOf('/media/otra.webp', byUrl)).toEqual({
      src: '/media/otra.webp',
      width: undefined,
      height: undefined,
    })
    expect(playableVideos(['/media/t/v.mp4'], media)).toEqual([
      {
        src: '/media/t/v.mp4',
        hls: '/media/t/hls-1/master.m3u8',
        poster: '/media/t/poster.webp',
        posterVariants: [{ url: '/media/t/poster-320.webp', width: 320, height: 180 }],
        aspect: 1920 / 1080,
        durationMs: 20_000,
      },
    ])
  })

  it('la versión más liviana', () => {
    expect(smallestVariant(variants)?.width).toBe(320)
    expect(smallestVariant([])).toBeUndefined()
  })

  it('tope según la red: ahorro de datos o 2G → 640, 3G → 960, si no sin tope', () => {
    expect(networkImageCap({ saveData: true, effectiveType: '4g' })).toBe(640)
    expect(networkImageCap({ effectiveType: 'slow-2g' })).toBe(640)
    expect(networkImageCap({ effectiveType: '2g' })).toBe(640)
    expect(networkImageCap({ effectiveType: '3g' })).toBe(960)
    expect(networkImageCap({ effectiveType: '4g' })).toBeUndefined()
    expect(networkImageCap(undefined)).toBeUndefined()
    expect(isDataSaver({ effectiveType: '2g' })).toBe(true)
    expect(isDataSaver({ effectiveType: '3g' })).toBe(false)
  })

  it('versiones hasta el tope (si ninguna cabe, la más chica)', () => {
    expect(capVariants(variants, 640)?.map((v) => v.width)).toEqual([640, 320])
    expect(capVariants(variants, 100)?.map((v) => v.width)).toEqual([320])
    expect(capVariants(variants, undefined)).toBe(variants)
  })
})
