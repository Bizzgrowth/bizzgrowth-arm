// Aplica el tema (claro/oscuro) antes del primer pintado para evitar el destello.
// Debe coincidir con THEME_STORAGE_KEY y readStored() de src/lib/theme.ts. Decisión del usuario
// (2026-11-17): la página se ve IGUAL en todas partes → siempre CLARA salvo que la persona elija
// a mano «Oscuro» (o «Sistema», que solo entonces sigue al equipo). Nunca por defecto el sistema.
;(() => {
  let stored = null
  try {
    stored = localStorage.getItem('inmo-theme')
  } catch {
    // Almacenamiento bloqueado: tema claro.
  }
  try {
    const dark =
      stored === 'dark' ||
      (stored === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
    if (dark) document.documentElement.classList.add('dark')
  } catch {
    // Sin matchMedia: tema claro.
  }
  // Portal abierto con búsqueda o filtros (`/?q=…`, p. ej. el buscador enviado antes de que la
  // página terminara de cargar): el HTML pre-renderizado trae el inicio curado y se oculta antes
  // del primer pintado (CSS `[data-portal-filtered]`, FILTERED_ATTR de src/public-app/search-store.ts).
  if (
    location.pathname === '/' &&
    /[?&](q|operationType|propertyType|city|zone|bedroomsMin|bathroomsMin|parkingMin|areaMin|areaMax|priceMin|priceMax|stratum)=[^&]/.test(
      location.search,
    )
  ) {
    document.documentElement.setAttribute('data-portal-filtered', '')
  }
  // Página 2+ o vista Mapa (sin filtros): el listado es lo principal; el inicio curado se
  // oculta igual (CSS `[data-portal-listing]`, LISTING_ATTR de src/public-app/search-store.ts).
  if (
    location.pathname === '/' &&
    /[?&](page=(?:[2-9]|[1-9]\d+)|view=map)(?:&|$)/.test(location.search)
  ) {
    document.documentElement.setAttribute('data-portal-listing', '')
  }
})()
