import {
  capVariants,
  type ImageVariant,
  networkImageCap,
  smallestVariant,
  srcSetOf,
} from '@/lib/responsive-image'

/*
 * Qué URL baja el visor en cada caso. En redes lentas (25–40 KB/s reales) lo que importa es
 * pintar algo al instante y no pedir de más: la foto nítida con el tope que permita la red, y
 * mientras llega, la versión de esa misma foto que la página ya tenga descargada.
 */

/** `src`/`srcset` de la foto nítida, sin versiones mayores que el tope de la red. */
export function photoSources(
  src: string,
  variants: readonly ImageVariant[] | undefined,
  cap: number | undefined = networkImageCap(),
): { src: string; srcSet?: string } {
  const capped = capVariants(variants, cap)
  if (!capped || capped.length === 0) return { src }
  // Con tope, el respaldo `src` tampoco puede ser el original (navegadores sin `srcset`).
  const top = capped.reduce((a, b) => (b.width > a.width ? b : a), capped[0] as ImageVariant)
  return { src: cap === undefined ? src : top.url, srcSet: srcSetOf(capped) }
}

/** URL de la miniatura de la tira: siempre la versión más liviana (la misma que la vista previa). */
export function stripSource(
  src: string,
  variants: readonly ImageVariant[] | undefined,
  thumb: string | null | undefined,
): string {
  return smallestVariant(variants)?.url ?? thumb ?? src
}

const absolute = (url: string) => {
  try {
    return new URL(url, document.baseURI).href
  } catch {
    return url
  }
}

/**
 * Vista previa para pintar mientras llega la foto nítida: la versión más grande de esa foto que ya
 * esté pintada en la página (galería, tira, la foto anterior del visor) y, si no hay ninguna, la
 * más liviana (≈10 KB, la misma de la tira). Sin versiones ni miniatura: ninguna.
 */
export function previewOf(
  src: string,
  variants: readonly ImageVariant[] | undefined,
  thumb: string | null | undefined,
): string | undefined {
  if (typeof document !== 'undefined') {
    const urls = new Set(
      [src, thumb, ...(variants ?? []).map((v) => v.url)]
        .filter((u): u is string => !!u)
        .map(absolute),
    )
    let best: HTMLImageElement | undefined
    for (const img of Array.from(document.querySelectorAll('img'))) {
      if (!img.complete || img.naturalWidth === 0 || !urls.has(img.currentSrc)) continue
      if (!best || img.naturalWidth > best.naturalWidth) best = img
    }
    if (best) return best.currentSrc
  }
  const light = smallestVariant(variants)?.url ?? thumb ?? undefined
  return light && light !== src ? light : undefined
}
