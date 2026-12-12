import { execFile } from 'node:child_process'
import { readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { build, type Plugin, type PluginOption, type ResolvedConfig, type Rolldown } from 'vite'
// Import relativo (se empaqueta con la config): la misma lista que usa el navegador.
import { PUBLIC_SHELL_FILES, ROBOTS_NOINDEX } from '../../../packages/contracts/src/seo'
import { ISLAND_HYDRATION, type IslandName } from '../src/public-app/island-names'
import { PUBLIC_ENTRY, PUBLIC_HTML } from './public-shell'
import { canonicalTags, jsonLdText, routeHead, routeJsonLd, setMeta } from './seo-head'

/*
 * PRE-RENDER de páginas públicas en el build (islas). Sin dependencias nuevas.
 *
 * 1. Tras el build del cliente se compila `src/prerender.tsx` aparte (SSR de Vite, TODO
 *    empaquetado y con las condiciones `browser`).
 * 2. Se ejecuta en Node sobre un DOM de happy-dom: cada página se pinta a HTML con sus partes
 *    interactivas marcadas como islas, y cada isla se pinta aparte como su propia raíz de React
 *    (la misma que hidrata el navegador, `public-app/main.tsx`).
 * 3. Se escribe `dist/<archivo>` = `public.html` (entrada pública, sin el router del panel) + ese
 *    HTML en `#root`, con título, canonical, CSS y la precarga de las islas de la primera
 *    pantalla. Los ESQUELETOS de catálogo y ficha (`PUBLIC_SHELL_FILES`) no se sirven tal cual:
 *    la API los completa por petición (`GET /seo/p/*`) con meta, datos y la foto principal.
 *
 * `index.html` queda igual (la SPA del panel y el respaldo): Caddy entrega cada archivo
 * pre-renderizado SOLO en su ruta (ver FRONTEND.md › Pre-render) y `vite preview` igual.
 */

const execFileAsync = promisify(execFile)
const runnerPath = () => fileURLToPath(new URL('./prerender-runner.ts', import.meta.url))

interface PrerenderResult {
  html: string
  title?: string
  description?: string
  shell?: 'catalog' | 'property'
  /** Islas presentes en la página (en orden). */
  islands?: string[]
}

export interface PrerenderRoute {
  /** Ruta exacta (sin query), p. ej. `/`; los esqueletos usan `/<archivo>`. */
  url: string
  /** Archivo de salida dentro de dist/, p. ej. `portal.html`. */
  file: string
  /** Fuentes propias de la página que pinta la primera pantalla (`<link rel="preload">`). */
  fonts?: RegExp[]
  /** Esqueleto de una página dinámica (lo completa la API; no se sirve en una ruta). */
  shell?: boolean
  /** Pública pero no indexable (`<meta name="robots">`; Caddy añade `X-Robots-Tag`). */
  noindex?: boolean
}

const NEWSREADER = /^newsreader-latin-wght-normal-.+\.woff2$/

export const PRERENDER_ROUTES: readonly PrerenderRoute[] = [
  // El titular del portal usa la serif editorial (Newsreader): se precarga solo aquí.
  { url: '/', file: 'portal.html', fonts: [NEWSREADER] },
  { url: '/publica-con-nosotros', file: 'publica.html', fonts: [NEWSREADER] },
  { url: '/terms', file: 'terms.html' },
  { url: '/privacy', file: 'privacy.html' },
  { url: '/aviso-de-privacidad', file: 'aviso.html' },
  { url: '/transmision-de-datos', file: 'transmision.html' },
  // Guardados de este navegador (sin datos en el HTML: la lista es una isla).
  { url: '/guardados', file: 'guardados.html', noindex: true },
  // El titular del catálogo también es serif: es la LCP en móvil.
  {
    url: `/${PUBLIC_SHELL_FILES.catalog}`,
    file: PUBLIC_SHELL_FILES.catalog,
    shell: true,
    fonts: [NEWSREADER],
  },
  { url: `/${PUBLIC_SHELL_FILES.property}`, file: PUBLIC_SHELL_FILES.property, shell: true },
]

/** URL pública del sitio SIN barra final (`VITE_PUBLIC_SITE_URL`); vacía = rutas relativas. */
export function siteUrl(env: Record<string, string | undefined>): string {
  const raw = (env.VITE_PUBLIC_SITE_URL ?? '').trim()
  if (!raw) return ''
  const url = new URL(raw)
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('VITE_PUBLIC_SITE_URL debe ser una URL http(s)')
  }
  return url.origin
}

/** `og:image` relativa → absoluta con la URL del sitio (sin URL, se deja relativa). */
export function withAbsoluteOgImage(html: string, site: string): string {
  if (!site) return html
  return html.replace(/(<meta property="og:image" content=")\/(?!\/)/g, `$1${site}/`)
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Arma el HTML final de una ruta a partir de `public.html` (o `index.html`) del build. */
export function composeDocument(
  shell: string,
  page: {
    url: string
    html: string
    title?: string
    description?: string
    css: string[]
    js: string[]
    /** Fuentes woff2 a precargar (rutas absolutas). */
    fonts?: string[]
    /** URL absoluta; sin VITE_PUBLIC_SITE_URL se omite. */
    canonical?: string
    /**
     * La entrada se ejecuta tras `load` y el primer pintado (`/entry-defer.js`): el JS
     * no retrasa la LCP. Sus módulos (y `js`) los precarga ese script en ese momento (`data-preload`).
     */
    deferEntry?: boolean
    /** Esqueleto de página dinámica: `data-shell` en vez de `data-prerender` (no se hidrata). */
    shellKind?: string
    /** `<meta name="robots" content="noindex, nofollow">` (página pública no indexable). */
    noindex?: boolean
    /** JSON-LD de la página (`<script type="application/ld+json">`, no ejecutable). */
    jsonLd?: Record<string, unknown> | null
    /** Etiquetas extra del `<head>` (p. ej. la verificación de Google del inicio). */
    head?: string[]
  },
): string {
  if (!shell.includes('<div id="root"></div>')) throw new Error('index.html sin <div id="root">')
  const extra = [
    ...(page.noindex ? [`<meta name="robots" content="${ROBOTS_NOINDEX}">`] : []),
    // Canonical + hreflang es-CO + og:url; etiquetas propias y JSON-LD.
    ...(page.canonical ? canonicalTags(page.canonical) : []),
    ...(page.head ?? []),
    ...(page.jsonLd
      ? [`<script type="application/ld+json">${jsonLdText(page.jsonLd)}</script>`]
      : []),
    ...(page.fonts ?? []).map(
      (href) => `<link rel="preload" as="font" type="font/woff2" href="${href}" crossorigin>`,
    ),
    ...page.css.map((href) => `<link rel="stylesheet" crossorigin href="${href}">`),
  ]
  const entryRe = /<script type="module" crossorigin src="([^"]+)"><\/script>/
  const entry = entryRe.exec(shell)?.[1]
  const shellPreloads = [
    ...shell.matchAll(/<link rel="modulepreload" crossorigin href="([^"]+)">/g),
  ].flatMap((m) => (m[1] ? [m[1]] : []))
  let out = shell
  // Con la entrada diferida, ningún módulo va en el <head>. Los imports estáticos de la
  // entrada los pide `/entry-defer.js` DESPUÉS del primer pintado (`data-preload`); los de la
  // página o las islas, el `import()` de Vite (precarga sus dependencias al pedirlas). Como
  // `modulepreload` terminaban de bajar antes del primer pintado y Lighthouse los contaba en el
  // camino de la LCP (~150 KB a 1,6 Mbps simulados); precargar los ~80 módulos de catálogo y
  // ficha a la vez costaba además ~100 ms de hilo principal (tiempo de bloqueo).
  const deferred = page.deferEntry && entry ? shellPreloads : []
  if (page.deferEntry && entry) {
    out = out.replace(/\s*<link rel="modulepreload"[^>]*>/g, '')
  } else {
    for (const href of page.js) {
      if (!shellPreloads.includes(href)) {
        extra.push(`<link rel="modulepreload" crossorigin href="${href}">`)
      }
    }
  }
  if (page.title) {
    out = out.replace(/<title>[\s\S]*?<\/title>/, `<title>${escapeHtml(page.title)}</title>`)
    // Open Graph y Twitter con el título de CADA página (antes compartían el genérico).
    out = setMeta(out, 'property', 'og:title', page.title)
    out = setMeta(out, 'name', 'twitter:title', page.title)
  }
  if (page.description) {
    out = out.replace(
      /<meta name="description" content="[^"]*"/,
      `<meta name="description" content="${escapeHtml(page.description)}"`,
    )
    out = setMeta(out, 'property', 'og:description', page.description)
    out = setMeta(out, 'name', 'twitter:description', page.description)
  }
  if (page.deferEntry && entry) {
    out = out.replace(
      entryRe,
      `<script type="module" src="/entry-defer.js" data-entry="${entry}" data-preload="${deferred.join(' ')}"></script>`,
    )
  }
  out = out.replace('</head>', `  ${extra.join('\n    ')}\n  </head>`)
  const mark = page.shellKind
    ? `data-shell="${escapeHtml(page.shellKind)}"`
    : `data-prerender="${escapeHtml(page.url)}"`
  return out.replace('<div id="root"></div>', `<div id="root" ${mark}>${page.html}</div>`)
}

/**
 * JS (con sus imports estáticos) y CSS de los chunks que contienen `modules`, sin lo que ya
 * carga la entrada pública (su `<script>` y sus `modulepreload`).
 */
function moduleAssets(bundle: Rolldown.OutputBundle, srcDir: string, modules: string[]) {
  const chunks = Object.values(bundle).filter((f) => f.type === 'chunk')
  const initial = new Set<string>()
  const visit = (set: Set<string>, fileName: string) => {
    const f = bundle[fileName]
    if (f?.type !== 'chunk' || set.has(fileName)) return
    set.add(fileName)
    for (const imp of f.imports) visit(set, imp)
  }
  for (const c of chunks) if (c.isEntry && c.name === PUBLIC_ENTRY) visit(initial, c.fileName)
  const wanted = modules.map((m) => path.join(srcDir, m))
  const own = new Set<string>()
  for (const c of chunks) {
    if (c.moduleIds.some((id) => wanted.includes(path.normalize(id.split('?')[0] ?? id)))) {
      visit(own, c.fileName)
    }
  }
  const css = new Set<string>()
  for (const f of own) {
    if (initial.has(f)) continue
    const chunk = bundle[f]
    if (chunk?.type === 'chunk') for (const c of chunk.viteMetadata?.importedCss ?? []) css.add(c)
  }
  const initialCss = new Set(
    [...initial].flatMap((f) => {
      const c = bundle[f]
      return c?.type === 'chunk' ? [...(c.viteMetadata?.importedCss ?? [])] : []
    }),
  )
  return {
    js: [...own].filter((f) => !initial.has(f)).map((f) => `/${f}`),
    css: [...css].filter((c) => !initialCss.has(c)).map((c) => `/${c}`),
  }
}

const islandModule = (name: string) => `public-app/islands/${name}.tsx`
/** Módulos que arranca cada esqueleto (el motor de páginas dinámicas + su página). */
const SHELL_MODULES: Record<string, string[]> = {
  catalog: ['public-app/dynamic-pages.tsx', 'public-app/pages/catalog.tsx'],
  property: ['public-app/dynamic-pages.tsx', 'public-app/pages/property.tsx'],
}

/** Islas que se hidratan con la primera pantalla (su JS se precarga en el HTML). */
export function eagerIslands(islands: readonly string[]): string[] {
  return [...new Set(islands)].filter(
    (n) => (ISLAND_HYDRATION as Record<string, string>)[n as IslandName] === 'eager',
  )
}

/** En el build del pre-render el CSS no importa (lo pone el build del cliente). */
function ignoreCss(): Plugin {
  return {
    name: 'inmo-prerender-ignore-css',
    enforce: 'pre',
    load(id) {
      if (/\.css(?:\?.*)?$/.test(id)) return ''
      return null
    },
  }
}

export function prerender(options: {
  entry: string
  /** Plugins del build SSR (los que transforman el código: router y React). */
  plugins: () => PluginOption[]
  routes?: readonly PrerenderRoute[]
}): Plugin {
  const routes = options.routes ?? PRERENDER_ROUTES
  let config: ResolvedConfig
  let assetsOf: (modules: string[]) => { js: string[]; css: string[] } = () => ({
    js: [],
    css: [],
  })
  let fonts = new Map<string, string[]>()
  return {
    name: 'inmo-prerender',
    apply: (_c, env) => env.command === 'build' && !env.isSsrBuild,
    configResolved(c) {
      config = c
    },
    // Open Graph exige URL absoluta: con VITE_PUBLIC_SITE_URL se antepone el dominio.
    transformIndexHtml(html) {
      return withAbsoluteOgImage(html, siteUrl({ ...process.env, ...config.env }))
    },
    // `post`: después de que Vite quite los chunks que solo traían CSS (p. ej. el de Lenis).
    generateBundle: {
      order: 'post',
      handler(_o, bundle) {
        const srcDir = path.join(config.root, 'src')
        const snapshot = { ...bundle }
        assetsOf = (modules) => moduleAssets(snapshot, srcDir, modules)
        const files = Object.keys(bundle)
        fonts = new Map(
          routes.map((r) => [
            r.url,
            files
              .filter((f) => (r.fonts ?? []).some((re) => re.test(path.basename(f))))
              .map((f) => `/${f}`),
          ]),
        )
      },
    },
    closeBundle: {
      sequential: true,
      async handler() {
        const outDir = path.resolve(config.root, config.build.outDir)
        const tmp = path.join(config.cacheDir, 'prerender')
        await build({
          configFile: false,
          root: config.root,
          mode: config.mode,
          envDir: config.envDir,
          logLevel: 'warn',
          resolve: { alias: config.resolve.alias },
          define: { 'process.env.NODE_ENV': JSON.stringify('production') },
          ssr: {
            noExternal: true,
            target: 'node',
            resolve: { conditions: ['browser', 'module', 'production'], externalConditions: [] },
          },
          plugins: [ignoreCss(), ...options.plugins()],
          build: {
            ssr: options.entry,
            outDir: tmp,
            emptyOutDir: true,
            minify: false,
            target: 'node24',
            copyPublicDir: false,
            rolldownOptions: { output: { entryFileNames: 'prerender.mjs' } },
          },
        })
        const shell = await readFile(path.join(outDir, PUBLIC_HTML), 'utf8')
        const site = siteUrl({ ...process.env, ...config.env })
        try {
          // Proceso aparte (ver prerender-runner.ts): DOM simulado y salida limpia.
          const results = path.join(tmp, 'resultado.json')
          await execFileAsync(
            process.execPath,
            [runnerPath(), path.join(tmp, 'prerender.mjs'), results, ...routes.map((r) => r.url)],
            { maxBuffer: 16 * 1024 * 1024 },
          )
          const pages: Record<string, PrerenderResult> = JSON.parse(await readFile(results, 'utf8'))
          for (const route of routes) {
            const page = pages[route.url]
            if (!page?.html) throw new Error(`Pre-render vacío para ${route.url}`)
            // La CSP (`script-src 'self'`) bloquea todo <script> en línea: nunca en el HTML.
            if (/<script(?![^>]*type="application\/ld\+json")[^>]*>/i.test(page.html)) {
              const dump = path.join(config.cacheDir, `prerender-error-${route.file}`)
              await writeFile(dump, page.html)
              throw new Error(
                `Pre-render de ${route.url} con <script> en línea (lo bloquea la CSP): ${dump}`,
              )
            }
            // Estáticas: JS de las islas de la primera pantalla; esqueletos: el motor de páginas
            // dinámicas y su página. Se piden y arrancan tras `load` y el primer pintado: si el JS se
            // evaluaba antes, el primer pintado (y la foto LCP) esperaban a React.
            const modules = route.shell
              ? (SHELL_MODULES[page.shell ?? ''] ?? [])
              : eagerIslands(page.islands ?? []).map(islandModule)
            const assets = assetsOf(modules)
            const html = composeDocument(shell, {
              url: route.url,
              html: page.html,
              title: page.title,
              description: page.description,
              css: assets.css,
              fonts: fonts.get(route.url) ?? [],
              js: assets.js,
              deferEntry: true,
              shellKind: route.shell ? page.shell : undefined,
              noindex: route.noindex,
              // Sin dominio no se publica canonical (relativo no lo aceptan los buscadores).
              canonical: site && !route.shell && !route.noindex ? `${site}${route.url}` : undefined,
              // JSON-LD (solo con dominio: exige URL absolutas) y etiquetas propias.
              jsonLd:
                site && !route.shell && !route.noindex ? routeJsonLd(route.url, site, page) : null,
              head: route.shell ? [] : routeHead(route.url),
            })
            await writeFile(path.join(outDir, route.file), html)
            config.logger.info(
              `  pre-render ${route.url} → ${route.file} (${(html.length / 1024).toFixed(1)} KB` +
                `${page.islands?.length ? `, islas: ${page.islands.join(', ')}` : ''})`,
            )
          }
        } finally {
          await rm(tmp, { recursive: true, force: true })
        }
      },
    },
  }
}

/** `vite preview` entrega el HTML pre-renderizado en su ruta, igual que Caddy. */
export function prerenderPreview(routes: readonly PrerenderRoute[] = PRERENDER_ROUTES): Plugin {
  return {
    name: 'inmo-prerender-preview',
    configurePreviewServer(server) {
      server.middlewares.use((req, _res, next) => {
        const pathname = (req.url ?? '/').split('?')[0]
        const route = routes.find((r) => !r.shell && r.url === pathname)
        if (route && (req.method === 'GET' || req.method === 'HEAD')) {
          const query = req.url?.slice(pathname?.length ?? 0) ?? ''
          req.url = `/${route.file}${query}`
        }
        next()
      })
    },
  }
}
