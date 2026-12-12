import { CARD_GALLERY_MAX, type CardPhoto } from '@inmobiliaria/contracts'

/*
 * `galleryThumbs` de demostración, igual que la API: fotos 2.ª–6.ª en versión liviana.
 * Las fotos de demo son de Unsplash, que redimensiona por `w=`: las "versiones" son la misma URL
 * con otro ancho (nunca la de 1200 px de la ficha). Otras URLs (subidas en la demo) no entran.
 */
const WIDTHS = [320, 480, 640, 960] as const
const SIZED = /([?&]w=)\d+/

export function mockGalleryThumbs(images: readonly string[]): CardPhoto[] {
  return images.slice(1, CARD_GALLERY_MAX).flatMap((url) => {
    if (!SIZED.test(url)) return []
    const at = (w: number) => url.replace(SIZED, `$1${w}`)
    return [
      {
        url: at(640),
        variants: WIDTHS.map((w) => ({ url: at(w), width: w, height: Math.round((w * 3) / 4) })),
      },
    ]
  })
}
