import type { Map as MapLibreMap, Marker } from 'maplibre-gl'

/** Caja de un marcador en pantalla (px), con el punto en el centro inferior. */
interface Box {
  left: number
  right: number
  top: number
  bottom: number
}

const GAP = 4
const PIN_HEIGHT = 30

const overlaps = (a: Box, b: Box) =>
  a.left < b.right + GAP &&
  b.left < a.right + GAP &&
  a.top < b.bottom + GAP &&
  b.top < a.bottom + GAP

/**
 * Marcadores que se tapan (barrios cercanos con el mapa alejado). En el orden del listado
 * (el de la página), el primero que cabe muestra su precio y los que lo pisarían quedan como un
 * punto (patrón Airbnb); al acercar el mapa vuelven a mostrar el precio. El resaltado
 * (`is-active`) siempre muestra el precio completo. Devuelve cuántos quedaron como punto.
 */
export function declutter(map: MapLibreMap, markers: Marker[]): number {
  const placed: Box[] = []
  let dots = 0
  for (const m of markers) {
    const pin = m.getElement()
    // Ancho con el precio (medido una vez: como punto ya no se puede medir).
    const width = Number(pin.dataset.w) || pin.offsetWidth
    pin.dataset.w = String(width)
    const at = map.project(m.getLngLat())
    const box = {
      left: at.x - width / 2,
      right: at.x + width / 2,
      top: at.y - PIN_HEIGHT,
      bottom: at.y,
    }
    const hidden = placed.some((p) => overlaps(p, box))
    pin.classList.toggle('is-dot', hidden)
    if (hidden) dots++
    else placed.push(box)
  }
  return dots
}
