import type { Plugin, Rolldown } from 'vite'

/*
 * ENTRADA PÚBLICA (FRONTEND.md › Entrada pública): `public.html` = el `index.html` del build
 * (mismas meta, fuentes precargadas, favicon, manifest y theme-init.js) pero arrancando
 * `src/public-app/main.tsx` en vez de la SPA del panel: sin router ni código del panel. Lo usan
 * las páginas pre-renderizadas (prerender.ts) y la API para los documentos de `/p/*`.
 */

export const PUBLIC_ENTRY = 'public'
export const PUBLIC_HTML = 'public.html'

/** JS (entrada + imports estáticos) y CSS de una entrada del bundle. */
export function entryGraph(bundle: Rolldown.OutputBundle, entryName: string) {
  const entry = Object.values(bundle).find(
    (f): f is Rolldown.OutputChunk => f.type === 'chunk' && f.isEntry && f.name === entryName,
  )
  if (!entry) return null
  const js: string[] = []
  const css = new Set<string>()
  const seen = new Set<string>()
  const visit = (fileName: string) => {
    const f = bundle[fileName]
    if (f?.type !== 'chunk' || seen.has(fileName)) return
    seen.add(fileName)
    js.push(fileName)
    for (const c of f.viteMetadata?.importedCss ?? []) css.add(c)
    for (const imp of f.imports) visit(imp)
  }
  visit(entry.fileName)
  return { entry: entry.fileName, imports: js.slice(1), css: [...css] }
}

/** Arma `public.html` a partir del `index.html` del build (puro, probado). */
export function composePublicHtml(
  indexHtml: string,
  graph: { entry: string; imports: string[]; css: string[] },
): string {
  const scriptRe = /<script type="module" crossorigin src="[^"]+"><\/script>/
  if (!scriptRe.test(indexHtml)) throw new Error('index.html sin <script type="module"> de entrada')
  const head = [
    ...graph.css.map((c) => `<link rel="stylesheet" crossorigin href="/${c}">`),
    ...graph.imports.map((f) => `<link rel="modulepreload" crossorigin href="/${f}">`),
  ]
  return (
    indexHtml
      // Las páginas públicas usan solo las dos familias de la marca (Newsreader + Inter;
      // docs/diseno/MARCA.md): `data-public` cambia la fuente de títulos (Plus Jakarta Sans, la
      // del panel) por Inter en el CSS y su precarga sobra (28 KB que competían con la foto LCP).
      .replace(/<html\b([^>]*)>/, (_m, attrs: string) => `<html${attrs} data-public>`)
      .replace(/\s*<link rel="preload" as="font"[^>]*plus-jakarta-sans[^>]*>/g, '')
      .replace(/\s*<link rel="modulepreload"[^>]*>/g, '')
      .replace(/\s*<link rel="stylesheet"[^>]*>/g, '')
      .replace(scriptRe, `<script type="module" crossorigin src="/${graph.entry}"></script>`)
      .replace('</head>', `  ${head.join('\n    ')}\n  </head>`)
  )
}

export function publicShell(): Plugin {
  return {
    name: 'inmo-public-shell',
    apply: (_c, env) => env.command === 'build' && !env.isSsrBuild,
    generateBundle: {
      // Después del plugin de HTML de Vite (index.html ya emitido con sus etiquetas).
      order: 'post',
      handler(_o, bundle) {
        const index = bundle['index.html']
        if (index?.type !== 'asset') this.error('No se generó index.html')
        const graph = entryGraph(bundle, PUBLIC_ENTRY)
        if (!graph) this.error('No se generó la entrada pública (src/public-app/main.tsx)')
        this.emitFile({
          type: 'asset',
          fileName: PUBLIC_HTML,
          source: composePublicHtml(String(index.source), graph),
        })
      },
    },
  }
}
