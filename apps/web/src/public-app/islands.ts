import type { ComponentType } from 'react'
import type { IslandName, IslandProps } from './island-names'

/*
 * Cargadores de las islas (un chunk por isla: la página solo descarga las que tiene y cuando las
 * hidrata). Lo usan el arranque público (`main.tsx`) y el build (`src/prerender.tsx`), que pinta
 * cada isla con el MISMO componente para que la hidratación coincida.
 */
export type IslandComponent = ComponentType<IslandProps>
type Loader = () => Promise<{ default: IslandComponent }>

export const ISLAND_LOADERS: Record<IslandName, Loader> = {
  'theme-toggle': () => import('./islands/theme-toggle'),
  'portal-search': () => import('./islands/portal-search'),
  'portal-cities': () => import('./islands/portal-cities'),
  'portal-city-tiles': () => import('./islands/portal-city-tiles'),
  'portal-featured': () => import('./islands/portal-featured'),
  'portal-recent': () => import('./islands/portal-recent'),
  'portal-results': () => import('./islands/portal-results'),
  'partner-form': () => import('./islands/partner-form'),
  'saved-link': () => import('./islands/saved-link'),
  'saved-list': () => import('./islands/saved-list'),
  'recently-viewed': () => import('./islands/recently-viewed'),
  'portal-menu': () => import('./islands/portal-menu'),
}
