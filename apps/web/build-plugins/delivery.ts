import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { brotliCompress, constants, gzip } from 'node:zlib'
import type { Plugin, ResolvedConfig } from 'vite'

/*
 * Plugins de ENTREGA del build de producción, sin dependencias:
 *  - `precompress`: .br (calidad 11) y .gz (nivel 9) de cada archivo de texto del build; Caddy
 *    los sirve con `file_server { precompressed br gzip }` (sin comprimir en cada petición y
 *    con la mejor compresión posible).
 *  - `serviceWorker`: emite `/sw.js` (entrada `sw` del build, src/sw/service-worker.ts) con la
 *    lista de precache del shell y una versión que cambia con cada despliegue.
 *  - `fontPreload`: `<link rel="preload">` de las dos fuentes variables (subconjunto latino) que
 *    pinta la primera pantalla; sin esto el navegador las descubre tarde (tras bajar el CSS).
 */

const brotli = promisify(brotliCompress)
const gz = promisify(gzip)
const COMPRESSIBLE = /\.(?:js|mjs|css|html|svg|json|webmanifest|txt|xml|md)$/
const MIN_BYTES = 1024

async function* walk(dir: string): AsyncGenerator<string> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) yield* walk(full)
    else yield full
  }
}

/** Escribe `<archivo>.br` y `<archivo>.gz` junto al archivo (si comprimen algo). */
export async function compressFile(file: string): Promise<void> {
  if (!COMPRESSIBLE.test(file)) return
  const raw = await readFile(file)
  if (raw.byteLength < MIN_BYTES) return
  const [br, gzipped] = await Promise.all([
    brotli(raw, {
      params: {
        [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
        [constants.BROTLI_PARAM_SIZE_HINT]: raw.byteLength,
      },
    }),
    gz(raw, { level: 9 }),
  ])
  if (br.byteLength < raw.byteLength) await writeFile(`${file}.br`, br)
  if (gzipped.byteLength < raw.byteLength) await writeFile(`${file}.gz`, gzipped)
}

export function precompress(): Plugin {
  let config: ResolvedConfig
  return {
    name: 'inmo-precompress',
    apply: 'build',
    configResolved(c) {
      config = c
    },
    // Secuencial y al final: el pre-render escribe antes su HTML en dist/.
    closeBundle: {
      order: 'post',
      sequential: true,
      async handler() {
        const outDir = path.resolve(config.root, config.build.outDir)
        for await (const file of walk(outDir)) await compressFile(file)
      },
    },
  }
}

export const SW_ENTRY = 'sw'

/** Archivos sin hash que forman el shell (además del index.html y el JS/CSS inicial). */
const SHELL_STATIC = ['/theme-init.js', '/favicon.svg', '/site.webmanifest']

export function serviceWorker(): Plugin {
  return {
    name: 'inmo-service-worker',
    apply: 'build',
    generateBundle(_options, bundle) {
      const sw = Object.values(bundle).find(
        (f) => f.type === 'chunk' && f.isEntry && f.name === SW_ENTRY,
      )
      if (sw?.type !== 'chunk') this.error('No se generó la entrada del Service Worker')
      if (sw.imports.length || sw.dynamicImports.length) {
        this.error('El Service Worker debe quedar en un solo archivo (sin imports compartidos)')
      }
      // JS/CSS del arranque: las entradas de la app y lo que importan de forma estática.
      const initial = new Set<string>()
      const visit = (fileName: string) => {
        const f = bundle[fileName]
        if (f?.type !== 'chunk' || initial.has(`/${fileName}`)) return
        initial.add(`/${fileName}`)
        for (const css of f.viteMetadata?.importedCss ?? []) initial.add(`/${css}`)
        for (const imp of f.imports) visit(imp)
      }
      for (const f of Object.values(bundle)) {
        if (f.type === 'chunk' && f.isEntry && f.name !== SW_ENTRY) visit(f.fileName)
      }
      const precache = ['/index.html', ...SHELL_STATIC, ...[...initial].sort()]
      const html = bundle['index.html']
      const htmlSource = html?.type === 'asset' ? String(html.source) : ''
      const version = createHash('sha256')
        .update(htmlSource)
        .update(JSON.stringify(precache))
        .update(sw.code)
        .digest('hex')
        .slice(0, 12)
      // El minificador puede repetir o incrustar las constantes: se reemplazan todas.
      const code = sw.code
        .replace(/(["'`])__SW_PRECACHE__\1/g, JSON.stringify(precache))
        .replaceAll('__SW_VERSION__', version)
      if (code.includes('__SW_PRECACHE__') || code.includes('__SW_VERSION__')) {
        this.error('No se pudo inyectar el precache en el Service Worker')
      }
      sw.code = code
    },
  }
}

/** Fuentes que se precargan (nombre del archivo de @fontsource sin hash). */
const PRELOAD_FONTS = [
  /^inter-latin-wght-normal-.+\.woff2$/,
  /^plus-jakarta-sans-latin-wght-normal-.+\.woff2$/,
]

export function fontPreload(): Plugin {
  return {
    name: 'inmo-font-preload',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        const files = Object.keys(ctx.bundle ?? {}).filter((f) =>
          PRELOAD_FONTS.some((re) => re.test(path.basename(f))),
        )
        return files.map((f) => ({
          tag: 'link',
          attrs: { rel: 'preload', as: 'font', type: 'font/woff2', href: `/${f}`, crossorigin: '' },
          injectTo: 'head' as const,
        }))
      },
    },
  }
}
