/*
 * Islas de las páginas públicas y CUÁNDO se hidratan (sin importar su código: lo usan el HTML
 * estático y el arranque). Cada nombre tiene su cargador en `islands.ts`.
 *  - `eager`: en cuanto arranca la entrada (primera pantalla: buscador, tema, ciudades).
 *  - `visible`: al acercarse a la pantalla (o al primer foco/toque dentro): lo de más abajo no
 *    descarga ni ejecuta nada hasta que hace falta (TBT en móviles).
 */
export const ISLAND_HYDRATION = {
  'theme-toggle': 'eager',
  'portal-search': 'eager',
  'portal-cities': 'eager',
  'portal-city-tiles': 'visible',
  'portal-featured': 'visible',
  'portal-recent': 'visible',
  'portal-results': 'visible',
  'partner-form': 'visible',
  // acceso a "Guardados" con su contador (cabecera) y la lista de `/guardados`.
  'saved-link': 'visible',
  'saved-list': 'eager',
  // "Vistos recientemente" en la portada (nada en el primer pintado).
  'recently-viewed': 'visible',
  // Menú ☰ de la cabecera (móvil/tableta).
  'portal-menu': 'visible',
} as const satisfies Record<string, 'eager' | 'visible'>

export type IslandName = keyof typeof ISLAND_HYDRATION

/** Props de una isla: deben poder viajar como JSON en el HTML (`data-props`). */
export type IslandProps = Record<string, string | number | boolean | null>
