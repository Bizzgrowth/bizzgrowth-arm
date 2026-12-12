import type { QueryClient } from '@tanstack/react-query'
import { createRouter, type ErrorComponentProps, type RouterHistory } from '@tanstack/react-router'
import { type ComponentType, lazy, Suspense } from 'react'
import type { NavPath } from './features/shell/nav-items'
import { routeTree } from './routeTree.gen'

// La 404 (ilustración de marca + motion) se descarga solo cuando hace falta: fuera del bundle
// inicial.
const NotFoundPage = lazy(() =>
  import('./features/shell/not-found').then((m) => ({ default: m.NotFound })),
)
function NotFound() {
  return (
    <Suspense fallback={null}>
      <NotFoundPage />
    </Suspense>
  )
}

/*
 * El error de ruta (ilustración + motion + botones, ~10 KB gzip con sus dependencias) también
 * va diferido. Debe poder mostrarse aunque la red falle: su chunk se descarga en reposo
 * tras el arranque (`prefetchDeferredShell`) y, si aun así no se puede bajar, se pinta
 * `RouteErrorFallback` (sin dependencias).
 */
type RouteErrorModule = { default: ComponentType<ErrorComponentProps> }
let routeErrorModule: Promise<RouteErrorModule> | undefined
function loadRouteError(): Promise<RouteErrorModule> {
  routeErrorModule ??= import('./features/shell/route-error')
    .then((m): RouteErrorModule => ({ default: m.RouteError }))
    .catch((): RouteErrorModule => {
      // Se reintenta la descarga en el siguiente error (la red pudo volver).
      routeErrorModule = undefined
      return { default: RouteErrorFallback }
    })
  return routeErrorModule
}
const RouteErrorLazy = lazy(loadRouteError)

/** Respaldo sin red: mensaje claro y recarga completa para reintentar. */
export function RouteErrorFallback() {
  return (
    <div className="flex min-h-[65vh] items-center justify-center px-4 py-10">
      <div role="alert" className="grid max-w-md justify-items-center gap-4 text-center">
        <h1 className="font-bold text-2xl tracking-tight">No pudimos mostrar esta página</h1>
        <p className="text-muted-foreground">
          Revisa tu conexión a internet y vuelve a intentarlo.
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="h-10 rounded-lg bg-primary px-4 font-medium text-primary-foreground text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          Reintentar
        </button>
      </div>
    </div>
  )
}

function RouteError(props: ErrorComponentProps) {
  return (
    <Suspense fallback={null}>
      <RouteErrorLazy {...props} />
    </Suspense>
  )
}

/** Descarga en reposo lo que el arranque difiere pero debe estar listo sin red (el error). */
export function prefetchDeferredShell() {
  const run = () => void loadRouteError()
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(run, { timeout: 4000 })
  } else {
    setTimeout(run, 2000)
  }
}

export interface RouterContext {
  queryClient: QueryClient
}

declare module '@tanstack/react-router' {
  interface StaticDataRouteOption {
    /** Texto de la miga de pan de la ruta. */
    crumb?: string
    /** Listado padre en las migas (p. ej. detalle de propiedad → /properties). */
    parent?: NavPath
    /** Grupo del menú sin página propia, como primera miga sin enlace («Plataforma»). */
    section?: string
  }
}

/** `history` solo se pasa en pruebas (memoria); en la app se usa el historial del navegador. */
export function createAppRouter(queryClient: QueryClient, history?: RouterHistory) {
  return createRouter({
    routeTree,
    history,
    context: { queryClient },
    // Precarga código y datos al pasar el ratón/enfocar un enlace.
    defaultPreload: 'intent',
    // La caché de datos la gestiona TanStack Query (staleTime por dominio).
    defaultPreloadStaleTime: 0,
    // SIN View Transitions en la navegación: mientras duran, el navegador muestra una captura
    // congelada encima de la página y descarta los clics (el usuario lo percibía como "tirones").
    // La entrada de cada página se anima con CSS (`.page-enter`), que no bloquea la interacción.
    defaultViewTransition: false,
    scrollRestoration: true,
    // En la app el documento no hace scroll: lo hace `#app-scroll` (ver AppLayout). Al navegar se
    // lleva arriba ese contenedor (la ventana sigue cubriendo las páginas públicas).
    scrollToTopSelectors: ['#app-scroll'],
    defaultNotFoundComponent: NotFound,
    defaultErrorComponent: RouteError,
  })
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>
  }
}
