import { useEffect, useRef } from 'react'

type IdleWindow = Window & {
  requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
  cancelIdleCallback?: (id: number) => void
}

/**
 * Precarga la página SIGUIENTE de un listado paginado cuando el navegador está libre: al
 * pulsar "Siguiente" los datos ya están en caché y la lista cambia sin esperar a la red. Se
 * repite al cambiar de página o de filtros (`filtersKey`) y no hace nada en la última página.
 */
export function usePrefetchNextPage(
  page: number | undefined,
  totalPages: number | undefined,
  prefetch: (nextPage: number) => unknown,
  filtersKey: string,
) {
  const run = useRef(prefetch)
  run.current = prefetch
  // biome-ignore lint/correctness/useExhaustiveDependencies: `filtersKey` vuelve a precargar al cambiar filtros
  useEffect(() => {
    if (!page || !totalPages || page >= totalPages) return
    const w = window as IdleWindow
    const go = () => void run.current(page + 1)
    if (w.requestIdleCallback) {
      const id = w.requestIdleCallback(go, { timeout: 1500 })
      return () => w.cancelIdleCallback?.(id)
    }
    const t = setTimeout(go, 300)
    return () => clearTimeout(t)
  }, [page, totalPages, filtersKey])
}
