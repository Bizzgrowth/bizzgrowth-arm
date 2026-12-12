import { Navigation } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { directionsLinks, type LatLng } from './geo-utils'

/** Icono de Waze simplificado (dibujo propio, sin marca registrada). */
function WazeGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4" fill="none">
      <path
        d="M4 13.5C4 8.8 7.6 5 12.2 5S20 8.6 20 12.6c0 3.4-2.6 5.4-5.4 5.4H9.8c-1.6 0-2.2 1.6-3.6 1.6-.8 0-1.4-.5-1.6-1.2"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <circle cx="10" cy="11" r="1" fill="currentColor" />
      <circle cx="14.5" cy="11" r="1" fill="currentColor" />
      <path
        d="M10 14c1.2 1 3.2 1 4.4 0"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  )
}

/**
 * "Cómo llegar" con enlaces (sin API de pago): Google Maps y Waze abren su app en el móvil o
 * la web en escritorio. Con ubicación aproximada lleva a la zona, no a la puerta.
 */
export function DirectionsLinks({
  to,
  approximate = false,
  className,
}: {
  to: LatLng
  approximate?: boolean
  className?: string
}) {
  const links = directionsLinks(to)
  const suffix = approximate ? ' (a la zona)' : ''
  return (
    <div className={cn('flex flex-wrap gap-2', className)}>
      <Button variant="outline" size="sm" asChild>
        <a href={links.google} target="_blank" rel="noopener noreferrer">
          <Navigation />
          Cómo llegar con Google Maps{suffix}
          <span className="sr-only"> (se abre en otra pestaña)</span>
        </a>
      </Button>
      <Button variant="outline" size="sm" asChild>
        <a href={links.waze} target="_blank" rel="noopener noreferrer">
          <WazeGlyph />
          Abrir en Waze{suffix}
          <span className="sr-only"> (se abre en otra pestaña)</span>
        </a>
      </Button>
    </div>
  )
}
