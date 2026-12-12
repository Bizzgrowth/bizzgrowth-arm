import {
  PUBLIC_COLLAGE_MEDIA,
  PUBLIC_COLLAGE_SIZES,
  PUBLIC_COVER_SIZES,
  PUBLIC_PAGE_DATA_ID,
  PUBLIC_SHELL_SLUG,
  type PublicPageData,
  type PublicProperty,
  type PublicPropertyPage,
  type PublicShellText,
  type PublicTenant,
} from '@inmobiliaria/contracts'
import { escapeHtml, jsonForScript } from './seo'

/*
 * Documentos de `/p/*` sobre los ESQUELETOS del build de la web (FRONTEND.md › Entrada
 * pública). La web genera `catalogo.html` y `ficha.html` (su entrada pública, sin el router del
 * panel, con la maquetación final en gris) y aquí se completan por petición:
 *  - el slug real en los enlaces;
 *  - los textos de la inmobiliaria (`data-ssr-text`) y su nombre en la cabecera;
 *  - en la ficha, la foto principal (LCP) en su hueco y su `preload` con `fetchpriority="high"`;
 *  - en el catálogo, la foto de la tarjeta del frente del collage (LCP en escritorio), solo
 *    desde `lg` (`<picture>` + `preload` con `media`: en móvil no se descarga);
 *  - los datos de la página (`PublicPageData`) como JSON NO ejecutable: React pinta sin esperar
 *    a la API.
 * Todo valor del usuario se escapa (HTML y JSON dentro de <script>). Funciones puras.
 */

/** URLs de la imagen principal (las mismas que pinta la galería de la web). */
export interface CoverImage {
  src: string
  srcset?: string
  alt: string
}

/** URL que se puede poner en el documento: relativa al sitio (`/…`) o http(s). */
export function isSafeUrl(url: string | null | undefined): url is string {
  if (!url) return false
  if (url.startsWith('/') && !url.startsWith('//')) return true
  return /^https?:\/\//i.test(url)
}

/** Foto principal de la ficha con su `srcset` (versiones procesadas), si tiene fotos. */
export function coverOf(p: PublicProperty): CoverImage | null {
  const src = p.images.find(isSafeUrl)
  if (!src) return null
  const variants = p.media.find((m) => m.url === src)?.variants ?? []
  const srcset = variants
    .filter((v) => isSafeUrl(v.url))
    .sort((a, b) => a.width - b.width)
    .map((v) => `${v.url} ${v.width}w`)
    .join(', ')
  return { src, srcset: srcset || undefined, alt: p.title }
}

/** Foto de la tarjeta del frente del collage (la misma URL y `srcset` que pinta la web). */
export function collageOf(
  item: PublicPropertyPage['items'][number] | undefined,
): CoverImage | null {
  if (!item) return null
  const variants = item.coverVariants.filter((v) => isSafeUrl(v.url))
  const src = variants.length > 0 ? item.images[0] : (item.coverThumbUrl ?? item.images[0])
  if (!isSafeUrl(src)) return null
  const srcset = [...variants]
    .sort((a, b) => a.width - b.width)
    .map((v) => `${v.url} ${v.width}w`)
    .join(', ')
  return { src, srcset: srcset || undefined, alt: '' }
}

const attr = (name: string, value: string | undefined) =>
  value === undefined ? '' : ` ${name}="${escapeHtml(value)}"`

/** `<link rel="preload">` de la foto LCP (descarga en paralelo al CSS, prioridad alta). */
export function coverPreload(c: CoverImage): string {
  return `<link rel="preload" as="image" fetchpriority="high"${attr('href', c.src)}${attr(
    'imagesrcset',
    c.srcset,
  )}${c.srcset ? attr('imagesizes', PUBLIC_COVER_SIZES) : ''}>`
}

/** `<img>` de la foto LCP para el hueco `cover` del esqueleto (mismas clases que la galería). */
export function coverImg(c: CoverImage): string {
  return `<img${attr('src', c.src)}${attr('srcset', c.srcset)}${
    c.srcset ? attr('sizes', PUBLIC_COVER_SIZES) : ''
  }${attr('alt', c.alt)} fetchpriority="high" class="aspect-[4/3] size-full object-cover">`
}

/** GIF transparente de 1×1: el `<img>` del collage por debajo de `lg` (no descarga nada). */
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=='

/** Preload de la foto del collage, solo donde se ve (`media`). */
export function collagePreload(c: CoverImage): string {
  return `<link rel="preload" as="image" fetchpriority="high"${attr('media', PUBLIC_COLLAGE_MEDIA)}${attr(
    'href',
    c.src,
  )}${attr('imagesrcset', c.srcset)}${c.srcset ? attr('imagesizes', PUBLIC_COLLAGE_SIZES) : ''}>`
}

/** Foto del collage para el hueco `collage` (mismas clases que la tarjeta de la web). */
export function collageImg(c: CoverImage): string {
  const srcset = c.srcset ?? c.src
  return `<picture><source${attr('media', PUBLIC_COLLAGE_MEDIA)}${attr('srcset', srcset)}${
    c.srcset ? attr('sizes', PUBLIC_COLLAGE_SIZES) : ''
  }><img src="${BLANK}" alt="" fetchpriority="high" class="size-full object-cover"></picture>`
}

export interface ShellFill {
  slug: string
  tenant: PublicTenant
  data: PublicPageData
  /** Solo la ficha: foto principal. */
  cover?: CoverImage | null
  /** Solo el catálogo: foto de la tarjeta del frente del collage. */
  collage?: CoverImage | null
}

const SLOT = (name: string) =>
  new RegExp(`<(div|span)\\b[^>]*\\bdata-ssr-slot="${name}"[^>]*>\\s*</\\1>`, 'g')
const TEXT = (name: PublicShellText) =>
  new RegExp(`(<span\\b[^>]*\\bdata-ssr-text="${name}"[^>]*>)[^<]*(</span>)`, 'g')

type WithImages = { images: string[]; videos?: string[] }
const safeMedia = <T extends WithImages>(p: T): T => ({
  ...p,
  images: p.images.filter(isSafeUrl),
  ...(p.videos ? { videos: p.videos.filter(isSafeUrl) } : {}),
})

/** Los datos incrustados solo llevan URLs seguras (`javascript:` y similares fuera). */
export function safePageData(d: PublicPageData): PublicPageData {
  return {
    ...d,
    ...(d.property ? { property: safeMedia(d.property) } : {}),
    ...(d.featured ? { featured: { ...d.featured, items: d.featured.items.map(safeMedia) } } : {}),
    ...(d.listing ? { listing: { ...d.listing, items: d.listing.items.map(safeMedia) } } : {}),
  }
}

/** Completa un esqueleto del build (ver arriba). */
export function fillShell(shell: string, f: ShellFill): string {
  const s = f.tenant.publicSettings
  const name = escapeHtml(f.tenant.name)
  const texts: Partial<Record<PublicShellText, string>> = {
    'tenant-name': name,
    ...(s.headline ? { headline: escapeHtml(s.headline) } : {}),
    ...(s.description ? { description: escapeHtml(s.description) } : {}),
    ...(s.city ? { city: escapeHtml(s.city) } : {}),
  }
  let html = shell.replaceAll(`/p/${PUBLIC_SHELL_SLUG}`, `/p/${encodeURIComponent(f.slug)}`)
  for (const [key, value] of Object.entries(texts) as [PublicShellText, string][]) {
    html = html.replace(TEXT(key), (_m, open: string, close: string) => `${open}${value}${close}`)
  }
  // Sin ciudad, su insignia no se muestra.
  if (!s.city) html = html.replace(/\bdata-ssr-optional="city"/g, 'data-ssr-optional="city" hidden')
  html = html.replace(
    SLOT('tenant-name'),
    () => `<span class="truncate font-display font-semibold">${name}</span>`,
  )
  const cover = f.cover
  html = html.replace(SLOT('cover'), () => (cover ? coverImg(cover) : ''))
  const collage = f.collage
  html = html.replace(SLOT('collage'), () => (collage ? collageImg(collage) : ''))
  const head = [
    ...(cover ? [coverPreload(cover)] : []),
    ...(collage ? [collagePreload(collage)] : []),
    `<script type="application/json" id="${PUBLIC_PAGE_DATA_ID}">${jsonForScript(safePageData(f.data))}</script>`,
  ]
  return html.replace(/<\/head>/i, () => `  ${head.join('\n    ')}\n  </head>`)
}
