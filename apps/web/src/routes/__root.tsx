import { createRootRouteWithContext, HeadContent, Outlet } from '@tanstack/react-router'
import { lazy, Suspense } from 'react'
import type { RouterContext } from '@/router'

// Los toasts (sonner) se cargan tras el primer render para aligerar el bundle inicial.
const Toaster = lazy(() => import('@/components/ui/sonner').then((m) => ({ default: m.Toaster })))
// La barra de progreso solo aparece en navegaciones de > 150 ms: no hace falta en el primer
// pintado (deja motion fuera del bundle inicial).
const RouteProgress = lazy(() =>
  import('@/features/shell/route-progress').then((m) => ({ default: m.RouteProgress })),
)

export const Route = createRootRouteWithContext<RouterContext>()({
  head: () => ({ meta: [{ title: 'Bizzgrowth ARM' }] }),
  component: RootLayout,
})

function RootLayout() {
  return (
    <>
      <HeadContent />
      <Suspense fallback={null}>
        <RouteProgress />
      </Suspense>
      <Outlet />
      <Suspense fallback={null}>
        <Toaster />
      </Suspense>
    </>
  )
}
