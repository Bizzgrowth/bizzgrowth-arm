// Imports relativos (se empaquetan con la config de Vite), como en prerender.ts.
import {
  breadcrumbLd,
  GOOGLE_SITE_VERIFICATION,
  ldGraph,
  organizationId,
  organizationLd,
  SITE_LANGUAGE,
  websiteId,
  websiteLd,
} from '../../../packages/contracts/src/site'

/*
 * SEO del `<head>` de las páginas pre-renderizadas: JSON-LD por ruta, Open Graph/Twitter
 * con el título de cada página, hreflang y la verificación de Google del inicio. Funciones puras
 * (las prueba tests/build-plugins/prerender.test.ts). El JSON-LD exige URL absolutas: sin
 * `VITE_PUBLIC_SITE_URL` no se publica (igual que el canonical).
 */

const escapeAttr = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** JSON dentro de `<script>`: sin `<`, `>` ni `&` literales (no puede cerrar la etiqueta). */
export function jsonLdText(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
}

/** Cambia el `content` de una `<meta>` o la añade antes de `</head>` si no existe. */
export function setMeta(html: string, attr: 'name' | 'property', key: string, value: string) {
  const tag = `<meta ${attr}="${key}" content="${escapeAttr(value)}" />`
  const re = new RegExp(`<meta ${attr}="${key.replace(/[.:]/g, '\\$&')}" content="[^"]*"\\s*/?>`)
  return re.test(html)
    ? html.replace(re, () => tag)
    : html.replace('</head>', () => `  ${tag}\n  </head>`)
}

/** `<link>` de canonical, hreflang (un solo idioma: se apunta a sí mismo) y `og:url`. */
export function canonicalTags(canonical: string): string[] {
  const href = escapeAttr(canonical)
  return [
    `<link rel="canonical" href="${href}">`,
    `<link rel="alternate" hreflang="${SITE_LANGUAGE.toLowerCase()}" href="${href}">`,
    `<link rel="alternate" hreflang="x-default" href="${href}">`,
    `<meta property="og:url" content="${href}">`,
  ]
}

/**
 * Etiquetas propias de una ruta. Inicio: la verificación de Google por `<meta>` (2.º método), solo
 * si hay un código configurado.
 */
export function routeHead(url: string): string[] {
  return url === '/' && GOOGLE_SITE_VERIFICATION
    ? [`<meta name="google-site-verification" content="${GOOGLE_SITE_VERIFICATION}">`]
    : []
}

/** JSON-LD de cada página indexable (null = sin bloque). */
export function routeJsonLd(
  url: string,
  site: string,
  page: { title?: string; description?: string },
): Record<string, unknown> | null {
  const base = site.replace(/\/+$/, '')
  const org = organizationLd(base)
  const webPage = (type: string) => ({
    '@type': type,
    '@id': `${base}${url}#pagina`,
    url: `${base}${url}`,
    ...(page.title ? { name: page.title } : {}),
    ...(page.description ? { description: page.description } : {}),
    inLanguage: SITE_LANGUAGE,
    isPartOf: { '@id': websiteId(base) },
    about: { '@id': organizationId(base) },
  })
  const crumbs = (name: string) =>
    breadcrumbLd([
      { name: 'Inicio', url: `${base}/` },
      { name, url: `${base}${url}` },
    ])
  if (url === '/') return ldGraph([org, websiteLd(base), webPage('CollectionPage')])
  // Resto (solicitud para inmobiliarias y legales): página del sitio con sus migas.
  return ldGraph([webPage('WebPage'), crumbs(page.title?.split(' · ')[0] ?? url)])
}
