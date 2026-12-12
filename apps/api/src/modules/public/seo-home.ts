import {
  breadcrumbLd,
  itemListLd,
  ldGraph,
  organizationId,
  organizationLd,
  SITE,
  SITE_LANGUAGE,
  websiteId,
  websiteLd,
} from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import type { AppDeps, AppEnv } from '../../context'
import { allItems, createCatalogCache, propertyPath } from '../robots/inventory'
import { createIndexCache, siblingUrl } from './routes'
import { absoluteUrl, escapeHtml, injectMeta, type SeoMeta } from './seo'
import {
  contentParams,
  homeSummary,
  type Landing,
  type LandingItem,
  landingDescription,
  landingPages,
  matchLanding,
} from './seo-landing'
import type { PublicDeps } from './service'

/*
 * `GET /seo/inicio`: Caddy envía aquí el documento de `/` (con o sin query). Es el HTML
 * pre-renderizado del portal (`portal.html`) con lo que depende del INVENTARIO publicado:
 *  - inicio (`/`): título y descripción con los tipos, operaciones y ciudades reales; JSON-LD de
 *    la inmobiliaria (zona = las ciudades con inventario), del sitio con su buscador y la lista de inmuebles;
 *  - búsqueda indexable (`/?operationType=sale&propertyType=apartment&city=Bogot%C3%A1`, ver
 *    `seo-landing.ts`): título, descripción, H1, canonical y `ItemList` desde los datos;
 *  - cualquier otra combinación de filtros: `noindex, follow` (sin páginas vacías ni duplicadas).
 * Si la API falla, Caddy entrega `portal.html` tal cual (textos de respaldo, sin ciudades).
 */

/** Archivo pre-renderizado del inicio (build de la web, junto a `index.html`). */
export const PORTAL_FILE = 'portal.html'
/** Inmuebles del `ItemList` del inicio (los más recientes). */
const HOME_LIST_SIZE = 12

const H1 = /(<h1\b[^>]*\bid="portal-titulo"[^>]*)>([\s\S]*?)<\/h1>/

/** Cambia el H1 del hero por el de la búsqueda; guarda el original (`data-ssr-default`). */
export function replaceHeading(html: string, heading: string): string {
  return html.replace(H1, (_m, open: string, inner: string) => {
    const original = inner.replace(/<[^>]*>/g, '').trim()
    return `${open} data-ssr-default="${escapeHtml(original)}">${escapeHtml(heading)}</h1>`
  })
}

const itemsLd = (base: string, items: readonly LandingItem[]) =>
  items.map((p) => ({ name: p.title, url: `${base}${propertyPath(p.slug, p.id)}` }))

function firstImage(base: string, items: readonly LandingItem[]): string | null {
  for (const p of items) {
    const url = absoluteUrl(p.images[0], base)
    if (url) return url
  }
  return null
}

export function homeMeta(
  base: string,
  items: readonly LandingItem[],
  summary: { heading: string; description: string; cities: { name: string }[] },
): SeoMeta {
  const canonical = `${base}/`
  return {
    title: `${SITE.name} · ${summary.heading}`,
    description: summary.description,
    canonical,
    image: `${base}${SITE.ogImagePath}`,
    imageAlt: `${SITE.name}: ${summary.heading.toLowerCase()}`,
    type: 'website',
    siteName: SITE.name,
    jsonLd: ldGraph([
      organizationLd(
        base,
        summary.cities.slice(0, 10).map((c) => c.name),
      ),
      websiteLd(base),
      {
        '@type': 'CollectionPage',
        '@id': `${canonical}#pagina`,
        url: canonical,
        name: `${SITE.name} · ${summary.heading}`,
        inLanguage: SITE_LANGUAGE,
        isPartOf: { '@id': websiteId(base) },
        about: { '@id': organizationId(base) },
      },
      itemListLd(
        'Inmuebles publicados recientemente',
        itemsLd(base, items.slice(0, HOME_LIST_SIZE)),
      ),
    ]),
  }
}

export function landingMeta(base: string, page: Landing, all: readonly LandingItem[]): SeoMeta {
  const canonical = `${base}${page.path}`
  return {
    title: page.title,
    description: landingDescription(page, all),
    canonical,
    image: firstImage(base, page.items) ?? `${base}${SITE.ogImagePath}`,
    imageAlt: page.heading,
    type: 'website',
    siteName: SITE.name,
    jsonLd: ldGraph([
      {
        '@type': 'CollectionPage',
        '@id': `${canonical}#pagina`,
        url: canonical,
        name: page.heading,
        inLanguage: SITE_LANGUAGE,
        isPartOf: { '@id': websiteId(base) },
      },
      itemListLd(page.heading, itemsLd(base, page.items)),
      breadcrumbLd([
        { name: 'Inicio', url: `${base}/` },
        { name: page.heading, url: canonical },
      ]),
    ]),
  }
}

export function seoHomeRoutes(deps: PublicDeps & Pick<AppDeps, 'env' | 'logger'>) {
  const r = new Hono<AppEnv>()
  const log = deps.logger.child({ module: 'seo' })
  const portal = createIndexCache(siblingUrl(deps.env.WEB_INTERNAL_URL, PORTAL_FILE), log)
  const catalogs = createCatalogCache(
    deps,
    (err) => log.warn({ err }, 'seo: no se pudo leer el inventario público'),
    30_000,
  )
  const base = deps.env.PUBLIC_APP_URL.replace(/\/+$/, '')

  r.get('/inicio', async (c) => {
    const doc = await portal()
    const params = new URL(c.req.url).searchParams
    let html = doc
    try {
      const items = allItems(await catalogs())
      const summary = homeSummary(items)
      if (summary) {
        const home = homeMeta(base, items, summary)
        if (contentParams(params).length === 0) {
          html = injectMeta(doc, home)
        } else {
          const landing = matchLanding(params, landingPages(items), items)
          html = landing
            ? replaceHeading(injectMeta(doc, landingMeta(base, landing, items)), landing.heading)
            : injectMeta(doc, { ...home, robots: 'noindex, follow' })
        }
      } else if (contentParams(params).length > 0) {
        html = doc.replace(
          /<\/head>/i,
          () => '  <meta name="robots" content="noindex, follow" />\n  </head>',
        )
      }
    } catch {
      // Sin inventario: el documento del build tal cual (sus textos de respaldo).
    }
    c.header('Cache-Control', 'no-cache')
    c.header('Content-Type', 'text/html; charset=utf-8')
    return c.body(html)
  })

  return r
}
