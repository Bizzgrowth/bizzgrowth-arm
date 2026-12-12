import { MapPin } from 'lucide-react'
import { Component, lazy, type ReactNode, Suspense, useEffect, useRef, useState } from 'react'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import type { LocationMapProps } from './location-map-impl'

/*
 * Envoltorios diferidos: MapLibre (+ worker y CSS) se descarga solo cuando el contenedor se
 * acerca a la pantalla. El contenedor reserva su alto (sin saltos de layout) y muestra un
 * esqueleto mientras tanto. Si WebGL no está disponible, se muestra un aviso sin romper la página.
 */

const LocationMapImpl = lazy(() => import('./location-map-impl'))

export function MapFallback({ message }: { message?: string }) {
  return (
    <div className="relative size-full">
      <Skeleton className="size-full rounded-none" />
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-muted-foreground text-sm">
        <MapPin className="size-6 opacity-60" aria-hidden="true" />
        {message && <p>{message}</p>}
      </div>
    </div>
  )
}

export class MapErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  override render() {
    if (this.state.failed) {
      return <MapFallback message="No pudimos mostrar el mapa en este navegador." />
    }
    return this.props.children
  }
}

let webgl: boolean | undefined

/** MapLibre necesita WebGL: sin él se muestra un aviso (y no se descarga la librería). */
export function supportsWebGL(): boolean {
  if (webgl !== undefined) return webgl
  try {
    const canvas = document.createElement('canvas')
    webgl = !!(canvas.getContext('webgl2') ?? canvas.getContext('webgl'))
  } catch {
    webgl = false
  }
  return webgl
}

type NetworkInfo = { saveData?: boolean; effectiveType?: string }
let prefetched = false

/**
 * Precarga en reposo del código del mapa (MapLibre + CSS), su worker y los glifos
 * básicos mientras el usuario mira la página: al llegar al mapa solo faltan las teselas. Se
 * omite con "ahorro de datos", redes 2G o sin WebGL (no habría mapa). Una vez por sesión.
 */
export function prefetchMap() {
  if (prefetched || typeof navigator === 'undefined' || !supportsWebGL()) return
  const conn = (navigator as Navigator & { connection?: NetworkInfo }).connection
  if (conn?.saveData || /2g$/.test(conn?.effectiveType ?? '')) return
  prefetched = true
  import('./location-map-impl')
    .then((m) => m.warmMapAssets())
    .catch(() => {
      prefetched = false
    })
}

/** Espera a que la página termine lo suyo (fotos, datos) y precarga el mapa en reposo. */
function usePrefetchMap() {
  useEffect(() => {
    let cancelIdle = () => {}
    const timer = window.setTimeout(() => {
      if (typeof window.requestIdleCallback === 'function') {
        const id = window.requestIdleCallback(prefetchMap, { timeout: 4000 })
        cancelIdle = () => window.cancelIdleCallback(id)
      } else {
        prefetchMap()
      }
    }, 1200)
    return () => {
      window.clearTimeout(timer)
      cancelIdle()
    }
  }, [])
}

export function useNearViewport<T extends Element>() {
  const ref = useRef<T>(null)
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      return
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true)
          io.disconnect()
        }
      },
      { rootMargin: '300px' },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [])
  return [ref, visible] as const
}

function MapFrame({
  className,
  label,
  children,
}: {
  className?: string
  label: string
  children: ReactNode
}) {
  const [ref, visible] = useNearViewport<HTMLElement>()
  usePrefetchMap()
  return (
    <section
      ref={ref}
      aria-label={label}
      className={cn('relative isolate overflow-hidden rounded-xl border bg-muted', className)}
    >
      {visible && !supportsWebGL() ? (
        <MapFallback message="Tu navegador no puede mostrar el mapa interactivo." />
      ) : visible ? (
        <MapErrorBoundary>
          <Suspense fallback={<MapFallback />}>{children}</Suspense>
        </MapErrorBoundary>
      ) : (
        <MapFallback />
      )}
    </section>
  )
}

export function LocationMap({ className, ...props }: LocationMapProps & { className?: string }) {
  return (
    <MapFrame className={className} label={props.label}>
      <LocationMapImpl {...props} />
    </MapFrame>
  )
}

export type { LocationMapProps } from './location-map-impl'
