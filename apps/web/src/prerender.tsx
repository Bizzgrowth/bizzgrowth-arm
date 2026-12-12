import { QueryClientProvider } from '@tanstack/react-query'
import { type ReactNode, StrictMode } from 'react'
import { prerender } from 'react-dom/static'
import { createQueryClient } from './lib/query-client'
import { MotionProvider } from './motion/motion-provider'
import type { IslandName, IslandProps } from './public-app/island-names'
import { IslandRoot } from './public-app/island-root'
import { ISLAND_LOADERS } from './public-app/islands'
import { STATIC_PAGES } from './public-app/static-pages'
import { StaticRender } from './public-app/static-render'

/*
 * Entrada del PRE-RENDER del build (`build-plugins/prerender.ts`). Se
 * compila aparte con las condiciones de navegador y se ejecuta en Node sobre un DOM de happy-dom.
 *  1. La página se pinta con `StaticRender`: lo interactivo queda como marcas `<Island>` vacías.
 *  2. Cada isla se pinta aparte con `IslandRoot`, EXACTAMENTE como la hidrata el navegador
 *     (`public-app/main.tsx`): mismos proveedores, mismos ids de `useId`.
 * `prerender` (react-dom/static) espera a lo diferido: los buscadores reciben la página completa.
 */

export interface PrerenderResult {
  html: string
  /** El build lleva su título y descripción al HTML estático. */
  title?: string
  description?: string
  shell?: 'catalog' | 'property'
  /** Islas de la página, en orden (el build precarga las de la primera pantalla). */
  islands: string[]
}

/** <script> ejecutable en línea (los JSON-LD no se ejecutan y la CSP los permite). */
export function hasInlineScript(html: string): boolean {
  return /<script(?![^>]*type="application\/ld\+json")[^>]*>/i.test(html)
}

async function renderToHtml(node: () => ReactNode): Promise<string> {
  // Cada `lazy` que se suspende (o límite grande) sale fuera de orden con un <script> (`$RC`) que la
  // CSP `script-src 'self'` bloquea (el contenido quedaría oculto y React lo re-renderiza en el
  // cliente). La primera pasada resuelve los `lazy`; en la siguiente ya no se suspenden.
  let html = ''
  for (let pass = 0; pass < 3; pass++) {
    const { prelude } = await prerender(node(), {
      // Sin esto React saca fuera de orden (con <script>) los límites grandes ya completos.
      progressiveChunkSize: Number.POSITIVE_INFINITY,
    })
    html = await new Response(prelude).text()
    if (!hasInlineScript(html)) break
  }
  return html
}

const unescapeAttr = (s: string) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')

/** Marca vacía de una isla tal como la serializa React (`Island` de static-render.tsx). */
const ISLAND_MARK =
  /<div data-island="([a-z-]+)"(?: data-props="([^"]*)")? class="contents"><\/div>/g

export async function render(url: string): Promise<PrerenderResult> {
  const page = STATIC_PAGES[url]
  if (!page) throw new Error(`Sin página estática para ${url}`)
  const queryClient = createQueryClient()
  const islandClient = createQueryClient()
  try {
    let html = await renderToHtml(() => (
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <MotionProvider>
            {/* Los esqueletos no tienen islas: React los reemplaza entero en el navegador. */}
            {page.shell ? page.element() : <StaticRender>{page.element()}</StaticRender>}
          </MotionProvider>
        </QueryClientProvider>
      </StrictMode>
    ))
    const islands: string[] = []
    for (const mark of [...html.matchAll(ISLAND_MARK)]) {
      const name = mark[1] as IslandName
      const load = ISLAND_LOADERS[name]
      if (!load) throw new Error(`Isla desconocida: ${name}`)
      const props = (mark[2] ? JSON.parse(unescapeAttr(mark[2])) : {}) as IslandProps
      const { default: Component } = await load()
      const inner = await renderToHtml(() => (
        <IslandRoot Component={Component} props={props} queryClient={islandClient} />
      ))
      html = html.replace(mark[0], `${mark[0].slice(0, -'</div>'.length)}${inner}</div>`)
      islands.push(name)
    }
    return {
      html,
      title: page.title,
      description: page.description,
      shell: page.shell,
      islands,
    }
  } finally {
    // Sin esto los temporizadores de recolección de TanStack Query (gcTime) mantienen vivo el
    // proceso del build varios minutos.
    queryClient.clear()
    islandClient.clear()
  }
}
