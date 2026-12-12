import { SITE, SITE_LANGUAGE } from '@inmobiliaria/contracts'

/*
 * SEO de los documentos públicos que arma la API (catálogo, ficha, inicio y búsquedas): la SPA no
 * ejecuta JS para los rastreadores ni para las vistas previas de WhatsApp/redes, así que la API
 * devuelve el MISMO HTML de la web con `<title>`, meta description, canonical, hreflang, Open
 * Graph, Twitter y JSON-LD inyectados. TODO valor del usuario se escapa (HTML y JSON dentro de
 * <script>). Los textos y el JSON-LD de cada página están en `seo-meta.ts` y `seo-home.ts`.
 */

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c] ?? c)
}

/** JSON seguro dentro de `<script type="application/ld+json">` (no puede cerrar la etiqueta). */
export function jsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

/** Texto plano de una línea, recortado sin cortar palabras. */
export function clip(text: string | null | undefined, max: number): string {
  const flat = (text ?? '').replace(/\s+/g, ' ').trim()
  if (flat.length <= max) return flat
  const cut = flat.slice(0, max - 1)
  const at = cut.lastIndexOf(' ')
  return `${(at > max * 0.6 ? cut.slice(0, at) : cut).trimEnd()}…`
}

/** URL absoluta http(s) o null (descarta `javascript:`, `data:`…). */
export function absoluteUrl(value: string | null | undefined, base: string): string | null {
  if (!value) return null
  try {
    const u = new URL(value, `${base.replace(/\/$/, '')}/`)
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null
  } catch {
    return null
  }
}

export interface SeoMeta {
  title: string
  description: string
  canonical: string
  image: string | null
  /** Texto alternativo de `og:image` (por defecto, el título). */
  imageAlt?: string
  type: 'website' | 'article'
  siteName: string
  /** Documento JSON-LD (normalmente `@graph`); reemplaza el que traiga el HTML. */
  jsonLd: Record<string, unknown> | null
  /** `noindex` (404) o `noindex, follow` (búsquedas no indexables): sin canonical ni hreflang. */
  robots?: 'noindex' | 'noindex, follow'
}

/** Inserta las etiquetas en el HTML de la web (reemplaza las genéricas que traiga). */
export function injectMeta(indexHtml: string, m: SeoMeta): string {
  const e = escapeHtml
  const indexable = !m.robots
  const tags = [
    `<meta name="description" content="${e(m.description)}" />`,
    indexable ? `<link rel="canonical" href="${e(m.canonical)}" />` : null,
    indexable
      ? `<link rel="alternate" hreflang="${SITE_LANGUAGE.toLowerCase()}" href="${e(m.canonical)}" />`
      : null,
    indexable ? `<link rel="alternate" hreflang="x-default" href="${e(m.canonical)}" />` : null,
    m.robots ? `<meta name="robots" content="${m.robots}" />` : null,
    `<meta property="og:type" content="${m.type}" />`,
    `<meta property="og:site_name" content="${e(m.siteName)}" />`,
    `<meta property="og:title" content="${e(m.title)}" />`,
    `<meta property="og:description" content="${e(m.description)}" />`,
    `<meta property="og:url" content="${e(m.canonical)}" />`,
    '<meta property="og:locale" content="es_CO" />',
    m.image ? `<meta property="og:image" content="${e(m.image)}" />` : null,
    m.image ? `<meta property="og:image:alt" content="${e(m.imageAlt ?? m.title)}" />` : null,
    `<meta name="twitter:card" content="${m.image ? 'summary_large_image' : 'summary'}" />`,
    `<meta name="twitter:title" content="${e(m.title)}" />`,
    `<meta name="twitter:description" content="${e(m.description)}" />`,
    m.image ? `<meta name="twitter:image" content="${e(m.image)}" />` : null,
    m.jsonLd ? `<script type="application/ld+json">${jsonForScript(m.jsonLd)}</script>` : null,
  ]
    .filter((t): t is string => t !== null)
    .join('\n    ')
  let html = indexHtml
    // Se quitan las etiquetas genéricas del HTML de la web que se van a reemplazar.
    .replace(/<meta\s+name=["']description["'][^>]*>\s*/i, '')
    .replace(/<link\s+rel=["']canonical["'][^>]*>\s*/gi, '')
    .replace(/<link\s+rel=["']alternate["']\s+hreflang=[^>]*>\s*/gi, '')
    .replace(/<meta\s+name=["']robots["'][^>]*>\s*/gi, '')
    .replace(/<meta\s+(?:property|name)=["'](?:og|twitter):[^"']*["'][^>]*>\s*/gi, '')
    .replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>\s*/gi, '')
  const title = `<title>${e(m.title)}</title>`
  html = /<title>[\s\S]*?<\/title>/i.test(html)
    ? html.replace(/<title>[\s\S]*?<\/title>/i, () => title)
    : html.replace(/<\/head>/i, () => `  ${title}\n  </head>`)
  return html.replace(/<\/head>/i, () => `  ${tags}\n  </head>`)
}

export function notFoundMeta(appUrl: string, path: string): SeoMeta {
  return {
    title: 'Página no encontrada',
    description: 'El catálogo o el inmueble que buscas no existe o ya no está disponible.',
    canonical: `${appUrl.replace(/\/$/, '')}${path}`,
    image: null,
    type: 'website',
    siteName: SITE.name,
    jsonLd: null,
    robots: 'noindex',
  }
}
