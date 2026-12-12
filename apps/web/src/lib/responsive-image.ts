import { PUBLIC_COLLAGE_SIZES, PUBLIC_COVER_SIZES } from '@inmobiliaria/contracts/seo'

/*
 * Imágenes por tamaño (`srcset` + `sizes`): el servidor genera versiones WebP por ancho
 * (320/480/640/960/1280/2560, nunca más grandes que el original) y el navegador baja solo la que
 * necesita según el ancho en pantalla y la densidad. Sin versiones (fotos externas o aún sin
 * procesar), se usa la URL original tal cual.
 */

export interface ImageVariant {
  url: string
  width: number
  height: number
}

/** Lo que necesita un `<img>` adaptable. */
export interface ResponsiveImage {
  /** URL de respaldo (la original). */
  src: string
  srcSet?: string
  width?: number
  height?: number
}

/**
 * Anchos en pantalla (`sizes`) de cada lugar donde se pinta una foto. En las tarjetas el valor
 * móvil está acotado a propósito (`50vw`, la mitad del ancho real): un teléfono de densidad 2 baja
 * la versión de 480 px y uno de densidad 3 la de 640 (1,3–1,8× en una tarjeta de 360 px, sin
 * diferencia visible en un listado) y no la de 960/1280 (3–4 veces más pesada). El detalle y el
 * visor piden la calidad real.
 */
export const IMAGE_SIZES = {
  /** Tarjetas del listado (internas y catálogo): 3 / 2 / 1 columnas (~360 px en escritorio). */
  card: '(min-width: 1280px) 360px, (min-width: 1024px) 30vw, (min-width: 640px) 45vw, 50vw',
  /** Portal: rejilla 1 / 2 / 3 / 4 columnas (contenedor de hasta 1600 px). */
  portalCard: '(min-width: 1536px) 380px, (min-width: 1024px) 31vw, (min-width: 640px) 47vw, 88vw',
  /** Portal, vista Lista: foto fija a la izquierda. */
  portalRow: '(min-width: 1024px) 320px, 128px',
  /** Portal, ciudades del inicio. */
  portalCity: '(min-width: 1024px) 50vw, 100vw',
  /** Miniatura de la tabla (48 px). */
  tableThumb: '48px',
  /** Foto principal de la galería del detalle. */
  galleryMain: '(min-width: 1280px) 760px, (min-width: 640px) 60vw, 100vw',
  /** Fotos secundarias de la galería (2×2 a la derecha). */
  galleryThumb: '(min-width: 1280px) 240px, 20vw',
  /** Galería del catálogo público (mitad del ancho en escritorio, 4 columnas). Mismo valor que
   * usa la API para la foto del documento de la ficha. */
  publicMain: PUBLIC_COVER_SIZES,
  publicThumb: '(min-width: 1280px) 300px, 25vw',
  /** Tira de miniaturas del visor y del gestor de multimedia. */
  strip: '64px',
  /** Collage de destacadas del catálogo (tarjetas de 19–21 rem; solo en escritorio). */
  collage: PUBLIC_COLLAGE_SIZES,
} as const

/** `srcset` con descriptores de ancho (`url 640w, …`), o undefined sin versiones. */
export function srcSetOf(variants: readonly ImageVariant[] | undefined): string | undefined {
  if (!variants || variants.length === 0) return undefined
  return [...variants]
    .sort((a, b) => a.width - b.width)
    .map((v) => `${v.url} ${v.width}w`)
    .join(', ')
}

/** Imagen adaptable de `url` con sus versiones (si las hay). */
export function responsiveImage(
  url: string,
  variants: readonly ImageVariant[] | undefined,
): ResponsiveImage {
  const top = variants && variants.length > 0 ? largest(variants) : undefined
  return { src: url, srcSet: srcSetOf(variants), width: top?.width, height: top?.height }
}

const largest = (vs: readonly ImageVariant[]) =>
  vs.reduce((a, b) => (b.width > a.width ? b : a), vs[0] as ImageVariant)

/**
 * La versión más chica que cubre `cssWidth` px a la densidad dada (para usos sin `srcset`, como
 * el póster de un video). Sin versiones → null.
 */
export function pickVariant(
  variants: readonly ImageVariant[] | undefined,
  cssWidth: number,
  dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1,
): ImageVariant | null {
  if (!variants || variants.length === 0) return null
  const need = cssWidth * Math.min(dpr, 2)
  const sorted = [...variants].sort((a, b) => a.width - b.width)
  return sorted.find((v) => v.width >= need) ?? (sorted.at(-1) as ImageVariant)
}

/** La versión más liviana (miniaturas de la tira y vista previa difuminada del visor). */
export function smallestVariant(
  variants: readonly ImageVariant[] | undefined,
): ImageVariant | undefined {
  if (!variants || variants.length === 0) return undefined
  return variants.reduce((a, b) => (b.width < a.width ? b : a), variants[0] as ImageVariant)
}

type NetworkInfo = { saveData?: boolean; effectiveType?: string }

const connection = (): NetworkInfo | undefined =>
  typeof navigator === 'undefined'
    ? undefined
    : (navigator as Navigator & { connection?: NetworkInfo }).connection

/** ¿"Ahorro de datos" activo o red 2G? (no se precarga nada que no se vaya a ver). */
export function isDataSaver(conn: NetworkInfo | undefined = connection()): boolean {
  return !!conn && (!!conn.saveData || /2g$/.test(conn.effectiveType ?? ''))
}

/**
 * Ancho máximo de foto que conviene bajar según la red que informa el navegador: con
 * "ahorro de datos" o 2G, 640 px; en 3G, 960 px; si no (o si el navegador no lo informa), sin tope.
 */
export function networkImageCap(conn: NetworkInfo | undefined = connection()): number | undefined {
  if (isDataSaver(conn)) return 640
  if (conn?.effectiveType === '3g') return 960
  return undefined
}

/** Versiones hasta `maxWidth` (si ninguna cabe, la más chica). Sin tope, las mismas. */
export function capVariants(
  variants: readonly ImageVariant[] | undefined,
  maxWidth: number | undefined,
): readonly ImageVariant[] | undefined {
  if (!variants || variants.length === 0 || maxWidth === undefined) return variants
  const fit = variants.filter((v) => v.width <= maxWidth)
  return fit.length > 0 ? fit : [smallestVariant(variants) as ImageVariant]
}
