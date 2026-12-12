import { type QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode, useEffect } from 'react'
import type { IslandProps } from './island-names'
import type { IslandComponent } from './islands'

/**
 * Raíz de una isla: la MISMA en el build (HTML) y en el navegador (hidratación). Todas las islas
 * de la página comparten el cliente de TanStack Query (una sola petición de `highlights` aunque
 * la usen dos islas). Motion no va aquí: solo lo cargan las islas que lo usan (sus features son
 * un chunk de ~29 KB que la primera pantalla no necesita).
 */
export function IslandRoot({
  Component,
  props,
  queryClient,
  onReady,
}: {
  Component: IslandComponent
  props: IslandProps
  queryClient: QueryClient
  /** Se llama cuando la isla ya está hidratada (sus manejadores responden). No cambia el HTML. */
  onReady?: () => void
}) {
  useEffect(() => onReady?.(), [onReady])
  return (
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <Component {...props} />
      </QueryClientProvider>
    </StrictMode>
  )
}
