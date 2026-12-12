import {
  CRAWLABLE_ASSET_PREFIXES,
  GOOGLE_VERIFICATION_FILE,
  INDEXABLE_PATHS,
  INDEXABLE_PREFIXES,
  LEGAL_DOCUMENTS,
  PAGE_UPDATED_AT,
} from '@inmobiliaria/contracts'
import type { AppDeps } from '../../context'
import { absoluteUrl } from '../public/seo'
import type { Landing } from '../public/seo-landing'
import { type CatalogEntry, propertyPath, SITEMAP_MAX_URLS } from './inventory'

/*
 * Robots y agentes: `robots.txt`, `sitemap.xml` y `security.txt`, generados
 * a partir de lo PÚBLICO únicamente (`inventory.ts`). Nunca correos, teléfonos privados, ids de
 * tenant ni rutas del panel. `llms.txt` está en `llms.ts`.
 */

const xml = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')

const day = (d: Date) => d.toISOString().slice(0, 10)

export function baseUrl(deps: Pick<AppDeps, 'env'>): string {
  return deps.env.PUBLIC_APP_URL.replace(/\/+$/, '')
}

/**
 * Buscadores y asistentes de IA que se identifican con nombre y URL pública (para que puedan
 * recomendar la plataforma). Son los exentos de la regla de
 * identificación de Caddy (`@agente_sin_identificar`, misma lista). `*-Extended` no rastrean:
 * son el permiso para usar lo público en sus modelos (Google y Apple).
 */
export const ALLOWED_AI_AGENTS = [
  'OAI-SearchBot',
  'ChatGPT-User',
  'GPTBot',
  'PerplexityBot',
  'Perplexity-User',
  'Claude-SearchBot',
  'Claude-User',
  'ClaudeBot',
  'Applebot',
  'Applebot-Extended',
  'Google-Extended',
  'Amazonbot',
  'DuckAssistBot',
  'MistralAI-User',
] as const

/**
 * Rastreo masivo sin recomendaciones ni tráfico de vuelta (corpus de entrenamiento abiertos y
 * extractores): se les pide no entrar. Los que no respetan robots.txt siguen chocando con la
 * regla de identificación de Caddy (403 sin `From`).
 */
export const BLOCKED_CRAWLERS = [
  'CCBot',
  'Bytespider',
  'Diffbot',
  'cohere-ai',
  'cohere-training-data-crawler',
  'Meta-ExternalAgent',
  'Omgilibot',
  'ImagesiftBot',
] as const

/**
 * `robots.txt` como LISTA BLANCA: `Disallow: /` y solo se abre lo público (fuente única:
 * `INDEXABLE_PATHS`/`INDEXABLE_PREFIXES` de contracts) más los recursos para pintarlo. No nombra
 * ninguna ruta del panel, del acceso ni de la API: quien lo lea no aprende qué existe. Los
 * buscadores aplican la regla más específica (la más larga), así que cada `Allow` gana al
 * `Disallow: /`. `/?` = el portal con filtros en la URL (búsquedas por ciudad, tipo y operación).
 */
export function renderRobots(base: string): string {
  return [
    '# Bizzgrowth ARM: reglas para buscadores y agentes de IA.',
    '# Solo es público lo que aparece aquí: portal de inmuebles, búsquedas, páginas informativas,',
    '# documentos legales y catálogos. Todo lo demás es privado.',
    '# IDENTIFICACIÓN OBLIGATORIA (robots, scrapers y agentes de IA): todo acceso automatizado debe',
    '# enviar un User-Agent con su nombre y una URL de contacto, y la cabecera From con el correo de',
    '# la persona responsable (RFC 9110). Sin eso la respuesta es 403. Registramos la IP de cada',
    '# acceso. No necesitan From los buscadores (Google, Bing, DuckDuckGo, Yandex, Apple), las',
    '# vistas previas de enlaces y estos asistentes de IA, que se identifican con nombre y URL',
    `# pública y pueden recomendar nuestros inmuebles: ${ALLOWED_AI_AGENTS.join(', ')}.`,
    `# Resumen del sitio para agentes de IA: ${base}/llms.txt`,
    '# Contacto de seguridad: /.well-known/security.txt',
    'User-agent: *',
    'Disallow: /',
    ...INDEXABLE_PATHS.map((p) => (p === '/' ? 'Allow: /$' : `Allow: ${p}`)),
    'Allow: /?',
    ...INDEXABLE_PREFIXES.map((p) => `Allow: ${p}`),
    'Allow: /llms.txt',
    'Allow: /sitemap.xml',
    // Verificación de Google Search Console (archivo en la raíz), solo si la instalación lo configura.
    ...(GOOGLE_VERIFICATION_FILE ? [`Allow: ${GOOGLE_VERIFICATION_FILE}`] : []),
    // Google renderiza el portal y pide sus datos a la API pública (solo lectura, sin datos
    // privados): sin esto, «Probar URL publicada» marca los XHR como bloqueados por robots.txt.
    'Allow: /api/public/portal/',
    'Allow: /api/public/catalog/',
    '# Recursos de las páginas públicas (estilos, scripts, imágenes y mapa).',
    ...CRAWLABLE_ASSET_PREFIXES.map((p) => `Allow: ${p}`),
    '# Archivos subidos: solo fotos de inmuebles, logos y fotos de ejemplo.',
    'Allow: /media/*/properties/',
    'Allow: /media/*/branding/',
    'Allow: /media/seed/',
    'Allow: /media/placeholder/',
    '',
    '# Rastreo masivo sin recomendaciones (corpus de entrenamiento y extractores): no.',
    ...BLOCKED_CRAWLERS.map((ua) => `User-agent: ${ua}`),
    'Disallow: /',
    '',
    `Sitemap: ${base}/sitemap.xml`,
    '',
  ].join('\n')
}

/** Vigencia de `security.txt` (RFC 9116 §2.5.5: obligatoria y de menos de un año). */
const SECURITY_TXT_DAYS = 180

/**
 * `security.txt` (RFC 9116): a dónde reportar una vulnerabilidad. Solo un contacto GENÉRICO del
 * equipo (`SECURITY_CONTACT`: `mailto:` o URL https), nunca datos personales. `Expires` se
 * calcula por día (se renueva solo mientras el servicio esté en pie).
 */
export function renderSecurityTxt(base: string, contact: string, now = new Date()): string {
  const expires = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + SECURITY_TXT_DAYS),
  )
  return [
    `Contact: ${contact}`,
    `Expires: ${expires.toISOString().replace('.000Z', 'Z')}`,
    'Preferred-Languages: es, en',
    `Canonical: ${base}/.well-known/security.txt`,
    '',
  ].join('\n')
}

/** Fotos por inmueble en el sitemap (Google admite 1000; las primeras bastan). */
export const SITEMAP_IMAGES_PER_URL = 20

interface SitemapUrl {
  loc: string
  lastmod?: string
  images?: string[]
}

/** Última modificación del contenido de las páginas informativas y legales (sin inventar). */
function pageLastmod(path: string): string | undefined {
  const legal = Object.values(LEGAL_DOCUMENTS).find((d) => d.path === path)
  return legal?.updatedAt ?? PAGE_UPDATED_AT[path]
}

/**
 * `sitemap.xml`: `lastmod` REAL por URL (inventario: su último cambio; páginas
 * informativas: `PAGE_UPDATED_AT`/legales; sin dato, sin `lastmod`), las fotos publicadas de cada
 * inmueble (`image:image`) y las búsquedas indexables. Se regenera con el inventario (caché 30 s).
 */
export function renderSitemap(
  base: string,
  catalogs: CatalogEntry[],
  landings: readonly Landing[] = [],
): string {
  const newest = catalogs
    .flatMap((c) => c.properties.map((p) => p.updatedAt.getTime()))
    .reduce((a, b) => Math.max(a, b), 0)
  const urls: SitemapUrl[] = INDEXABLE_PATHS.map((path) => ({
    loc: `${base}${path}`,
    lastmod: path === '/' ? (newest ? day(new Date(newest)) : undefined) : pageLastmod(path),
  }))
  for (const l of landings) urls.push({ loc: `${base}${l.path}`, lastmod: day(l.lastmod) })
  // con UNA sola inmobiliaria publicando, su catálogo `/p/:slug` repite el portal `/`
  // (su canonical es el portal): no se lista. Sus fichas sí.
  const publishing = catalogs.filter((c) => c.properties.length > 0).length
  for (const c of catalogs) {
    const slug = encodeURIComponent(c.slug)
    const latest = c.properties[0]?.updatedAt
    if (publishing > 1 || c.properties.length === 0) {
      urls.push({ loc: `${base}/p/${slug}`, lastmod: latest ? day(latest) : undefined })
    }
    for (const p of c.properties) {
      urls.push({
        loc: `${base}${propertyPath(c.slug, p.id)}`,
        lastmod: day(p.updatedAt),
        images: p.images
          .map((i) => absoluteUrl(i, base))
          .filter((u): u is string => u !== null)
          .slice(0, SITEMAP_IMAGES_PER_URL),
      })
    }
  }
  const body = urls
    .slice(0, SITEMAP_MAX_URLS)
    .map((u) => {
      const lastmod = u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''
      const images = (u.images ?? [])
        .map((i) => `<image:image><image:loc>${xml(i)}</image:loc></image:image>`)
        .join('')
      return `  <url><loc>${xml(u.loc)}</loc>${lastmod}${images}</url>`
    })
    .join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${body}\n</urlset>\n`
}
