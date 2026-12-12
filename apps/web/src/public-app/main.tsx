import { startTransition } from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { createQueryClient } from '@/lib/query-client'
import { setupServiceWorker } from '@/lib/service-worker'
import '@/styles/public.css'
import { ISLAND_HYDRATION, type IslandName, type IslandProps } from './island-names'
import { IslandRoot } from './island-root'
import { ISLAND_LOADERS } from './islands'
import { capturePrepaint } from './prepaint'
import { capturePendingClicks, replayPress, takeEarlyPress } from './replay'
import { hasListingFocus, parseCatalogQuery } from './search-store'

/*
 * ENTRADA PÚBLICA (FRONTEND.md › Entrada pública). Sin el router ni nada del panel:
 *  - Páginas pre-renderizadas (portal, legales, "Publica con nosotros"): el HTML ya está pintado y
 *    solo se HIDRATAN sus islas (`[data-island]`), cada una en su propia tarea: primero las de la
 *    primera pantalla y el resto al acercarse a la pantalla (o al primer foco/toque).
 *  - Catálogo y ficha (`/p/*`, documento de la API con los datos incrustados): se pintan con
 *    React sobre el esqueleto del build, sin esperar a la API.
 * Los enlaces entre páginas públicas son `<a href>` normales (documentos independientes); el
 * panel (`/login`, `/dashboard`…) sigue en `index.html` con su propia entrada.
 */

declare global {
  // Configuración global de Zod 4 (`z.config()` escribe en este mismo objeto).
  var __zod_globalConfig: { jitless?: boolean } | undefined
}
// Zod no va en el arranque público, pero el mapa de la ficha lo carga diferido: sin JIT no hace
// la sonda `new Function` que la CSP (`script-src 'self'`) registra como violación (igual que
// main.tsx del panel).
globalThis.__zod_globalConfig = Object.assign(globalThis.__zod_globalConfig ?? {}, {
  jitless: true,
})

setupServiceWorker()

const queryClient = createQueryClient()
const rootEl = document.getElementById('root')

/** Islas a la espera de acercarse a la pantalla (elemento observado → hidratar). */
const pending = new Map<Element, () => void>()

/** Cede el hilo principal entre hidrataciones (cada isla en su propia tarea: TBT). */
const yieldToMain = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

function islandProps(el: HTMLElement): IslandProps {
  try {
    return el.dataset.props ? (JSON.parse(el.dataset.props) as IslandProps) : {}
  } catch {
    return {}
  }
}

async function hydrateIsland(el: HTMLElement) {
  if (el.dataset.hydrated) return
  el.dataset.hydrated = 'pending'
  const name = el.dataset.island as IslandName
  const load = ISLAND_LOADERS[name]
  if (!load) return
  // Lo que el usuario pulse mientras se descarga e hidrata la isla se repite al terminar.
  const clicks = capturePendingClicks(el)
  const { default: Component } = await load()
  const onReady = () => {
    clicks.stop()
    el.dataset.hydrated = 'true'
    const target = clicks.take() ?? takeEarlyPress(el)
    if (target) requestAnimationFrame(() => replayPress(target))
  }
  startTransition(() => {
    hydrateRoot(
      el,
      <IslandRoot
        Component={Component}
        props={islandProps(el)}
        queryClient={queryClient}
        onReady={onReady}
      />,
    )
  })
}

/** Hidrata al acercarse a la pantalla, o antes si el usuario la toca o enfoca algo dentro. */
function hydrateWhenNeeded(el: HTMLElement, observer: IntersectionObserver | null) {
  const now = () => {
    observer?.unobserve(el.firstElementChild ?? el)
    for (const type of ['pointerdown', 'focusin', 'keydown'] as const) {
      el.removeEventListener(type, now, true)
    }
    void hydrateIsland(el)
  }
  for (const type of ['pointerdown', 'focusin', 'keydown'] as const) {
    el.addEventListener(type, now, { capture: true, once: true })
  }
  if (observer) {
    pending.set(el.firstElementChild ?? el, now)
    // `display: contents` no tiene caja: se observa su contenido.
    observer.observe(el.firstElementChild ?? el)
  } else {
    void hydrateIsland(el)
  }
}

async function startIslands(root: HTMLElement) {
  const islands = [...root.querySelectorAll<HTMLElement>('[data-island]')]
  // Con filtros en la URL (`/?q=…`) el listado ES el contenido principal: va con la primera pantalla.
  const filtered = hasListingFocus(parseCatalogQuery(window.location.search))
  const eager = islands.filter(
    (el) =>
      ISLAND_HYDRATION[el.dataset.island as IslandName] === 'eager' ||
      (filtered && el.dataset.island === 'portal-results'),
  )
  const later = islands.filter((el) => !eager.includes(el))
  const observer =
    typeof IntersectionObserver === 'function'
      ? new IntersectionObserver(
          (entries) => {
            for (const e of entries) {
              if (!e.isIntersecting) continue
              pending.get(e.target)?.()
              pending.delete(e.target)
            }
          },
          { rootMargin: '400px 0px' },
        )
      : null
  for (const el of eager) {
    await hydrateIsland(el)
    await yieldToMain()
  }
  for (const el of later) hydrateWhenNeeded(el, observer)
  initSmoothScroll()
}

/** Scroll suave (Lenis) en escritorio, como `useLenis` del catálogo (no táctil ni movimiento reducido). */
function initSmoothScroll() {
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  const coarse = window.matchMedia?.('(pointer: coarse)').matches
  if (reduce || coarse) return
  const run = () =>
    void Promise.all([import('lenis'), import('lenis/dist/lenis.css')]).then(
      ([{ default: Lenis }]) => new Lenis({ autoRaf: true, lerp: 0.11, anchors: true }),
    )
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(run, { timeout: 3000 })
  } else {
    setTimeout(run, 1500)
  }
}

async function startDynamicPage(root: HTMLElement) {
  const { renderDynamicPage } = await import('./dynamic-pages')
  const app = await renderDynamicPage(window.location.pathname, queryClient)
  // Lo escrito en el esqueleto antes de que React lo reemplace no se pierde.
  capturePrepaint(root)
  const reactRoot = createRoot(root)
  // En una transición el render se reparte en tareas cortas (TBT en móviles).
  startTransition(() => reactRoot.render(app))
}

if (rootEl) {
  if (rootEl.dataset.shell || !rootEl.dataset.prerender) void startDynamicPage(rootEl)
  else void startIslands(rootEl)
}
