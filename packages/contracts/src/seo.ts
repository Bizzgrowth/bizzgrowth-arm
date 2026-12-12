/*
 * Indexación (robots.txt, sitemap.xml, llms.txt, meta robots, X-Robots-Tag): fuente única de
 * qué rutas de la web son públicas e indexables. Lo usan la API (robots/sitemap/llms y
 * cabeceras) y la web (`<meta name="robots">` por ruta). Todo lo que no esté aquí es privado.
 */

/** Rutas exactas públicas e indexables. */
export const INDEXABLE_PATHS = [
  '/',
  '/publica-con-nosotros',
  // página «Quiénes somos» (proyectos, servicios y contacto).
  '/terms',
  '/privacy',
  '/aviso-de-privacidad',
  '/transmision-de-datos',
] as const

/** Prefijos públicos indexables (catálogo público de cada inmobiliaria). */
export const INDEXABLE_PREFIXES = ['/p/'] as const

/**
 * Recursos que un buscador necesita para PINTAR las páginas públicas (build, imágenes, iconos y
 * mapa). `robots.txt` es una lista blanca: todo lo demás queda cerrado con `Disallow: /`,
 * sin nombrar las rutas del panel, del acceso ni de la API (no sirve de mapa a un atacante).
 */
export const CRAWLABLE_ASSET_PREFIXES = [
  '/assets/',
  '/img/',
  '/brand/',
  '/tiles/',
  '/favicon',
  '/apple-touch-icon.png',
  '/icon-',
  '/site.webmanifest',
  '/theme-init.js',
  '/entry-defer.js',
] as const

export const ROBOTS_INDEX = 'index, follow'
export const ROBOTS_NOINDEX = 'noindex, nofollow'

/** ¿La ruta de la web (sin query) es pública e indexable? */
export function isIndexablePath(pathname: string): boolean {
  const path = pathname.split(/[?#]/)[0] || '/'
  if ((INDEXABLE_PATHS as readonly string[]).includes(path)) return true
  return INDEXABLE_PREFIXES.some((p) => path.startsWith(p) && path.length > p.length)
}

// --- Documentos públicos servidos por la API (`GET /seo/p/*`) -------------------------
// Sin Zod (este archivo va en el arranque de la web). La web genera en el build los esqueletos
// de estas páginas y la API los completa con meta, datos y la foto principal.

/** Esqueletos del build (junto a `index.html`) para el catálogo y la ficha pública. */
export const PUBLIC_SHELL_FILES = { catalog: 'catalogo.html', property: 'ficha.html' } as const

/**
 * Id del `<script type="application/json">` con los datos de la página (`PublicPageData`): la
 * web pinta la primera pantalla sin esperar a la API. No es ejecutable (la CSP no lo bloquea).
 */
export const PUBLIC_PAGE_DATA_ID = 'inmo-public-data'

/**
 * Huecos del esqueleto que rellena la API (`data-ssr-slot` en el HTML del build):
 *  - `cover`: foto principal de la ficha (LCP, con `srcset` y `fetchpriority="high"`).
 *  - `tenant-name`: nombre de la inmobiliaria en la cabecera.
 *  - `collage`: foto de la tarjeta del frente del collage del catálogo (LCP en escritorio).
 */
export const PUBLIC_SHELL_SLOTS = ['cover', 'tenant-name', 'collage'] as const
export type PublicShellSlot = (typeof PUBLIC_SHELL_SLOTS)[number]

/**
 * Textos del esqueleto que la API reemplaza (`data-ssr-text`, contenido escapado): nombre,
 * titular, descripción y ciudad de la inmobiliaria. Titular y descripción traen en el HTML el
 * texto por defecto de la web (la API solo lo cambia si la inmobiliaria configuró el suyo).
 * `data-ssr-optional="city"` se oculta (`hidden`) si no hay ciudad.
 */
export const PUBLIC_SHELL_TEXTS = ['tenant-name', 'headline', 'description', 'city'] as const
export type PublicShellText = (typeof PUBLIC_SHELL_TEXTS)[number]

/** Slug de relleno de los esqueletos: la API lo cambia por el real en todos los enlaces. */
export const PUBLIC_SHELL_SLUG = 'inmo-ssr-slug'

/**
 * `sizes` de la foto principal de la ficha pública. La web (galería) y la API (foto del
 * esqueleto y su `preload`) usan el MISMO valor: el navegador elige la misma versión del
 * `srcset` y React reutiliza la imagen ya descargada.
 */
export const PUBLIC_COVER_SIZES = '(min-width: 1280px) 620px, (min-width: 640px) 50vw, 100vw'

/** `sizes` de las fotos del collage del catálogo (solo escritorio; misma idea que la portada). */
export const PUBLIC_COLLAGE_SIZES = '(min-width: 1024px) 336px, 1px'
/** Desde aquí se ve el collage (`lg`): el documento solo descarga su foto en ese ancho. */
export const PUBLIC_COLLAGE_MEDIA = '(min-width: 64rem)'
