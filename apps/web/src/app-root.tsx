import { type QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { StrictMode } from 'react'
import { MotionProvider } from './motion/motion-provider'
import type { createAppRouter } from './router'

/**
 * Árbol raíz de la app. Lo usan `main.tsx` (navegador) y `prerender.tsx` (HTML estático de `/`
 * en el build): el MISMO árbol en los dos lados es lo que permite hidratar sin diferencias.
 */
export function AppRoot({
  router,
  queryClient,
}: {
  router: ReturnType<typeof createAppRouter>
  queryClient: QueryClient
}) {
  return (
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <MotionProvider>
          <RouterProvider router={router} />
        </MotionProvider>
      </QueryClientProvider>
    </StrictMode>
  )
}
