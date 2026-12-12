import type { NearbyCategory } from '@inmobiliaria/contracts'

/** Colores por categoría (puntos del mapa y la lista): legibles en claro y oscuro. */
export const NEARBY_COLORS: Record<NearbyCategory, string> = {
  transport: '#3b82f6',
  school: '#a855f7',
  supermarket: '#f59e0b',
  park: '#22a35a',
  health: '#ef4444',
  mall: '#ec4899',
}
