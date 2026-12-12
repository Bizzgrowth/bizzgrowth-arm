import { lazy, Suspense } from 'react'
import { MapErrorBoundary, MapFallback, supportsWebGL } from '@/features/maps/lazy-maps'
import { cn } from '@/lib/utils'
import type { ResultsMapProps } from './results-map-impl'

/*
 * Mapa del listado DIFERIDO: MapLibre (+ su CSS y worker) solo se descarga al elegir la
 * vista Mapa (o se precarga al acercar el puntero a «Mapa»). Nada de esto va en el arranque.
 */
const load = () => import('./results-map-impl')
const ResultsMapImpl = lazy(load)

let prefetched = false
/** Precarga el chunk del mapa (al pasar por el botón «Mapa»). */
export function prefetchResultsMap() {
  if (prefetched || typeof window === 'undefined' || !supportsWebGL()) return
  prefetched = true
  load().catch(() => {
    prefetched = false
  })
}

export function ResultsMap({ className, ...props }: ResultsMapProps & { className?: string }) {
  return (
    <section
      aria-label="Mapa de resultados"
      className={cn('relative isolate overflow-hidden rounded-2xl border bg-muted', className)}
    >
      {!supportsWebGL() ? (
        <MapFallback message="Tu navegador no puede mostrar el mapa interactivo." />
      ) : (
        <MapErrorBoundary>
          <Suspense fallback={<MapFallback />}>
            <ResultsMapImpl {...props} />
          </Suspense>
        </MapErrorBoundary>
      )}
    </section>
  )
}
