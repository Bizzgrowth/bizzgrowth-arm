import { useVirtualizer } from '@tanstack/react-virtual'
import { useLayoutEffect, useRef, useState } from 'react'

/** Desde cuántas filas conviene virtualizar una tabla (por debajo se pintan todas). */
export const VIRTUAL_ROWS_FROM = 60

/**
 * Filas VIRTUALIZADAS de una tabla del panel. El panel se desplaza en `#app-scroll`
 * (no la ventana): solo se pintan las filas cerca de la pantalla y dos filas espaciadoras
 * (`padTop`/`padBottom`) conservan el alto total, la cabecera y los anchos de columna de la
 * `<table>`. Con pocas filas (`count < VIRTUAL_ROWS_FROM`) no hace nada: `rows` es `null` y la
 * tabla pinta todo como siempre. El foco con Tab sigue funcionando: al enfocar una fila el
 * navegador la desplaza a la vista y las siguientes se pintan antes del siguiente Tab.
 */
export function useVirtualTableRows<T extends HTMLElement>({
  count,
  estimateSize,
  overscan = 10,
}: {
  count: number
  /** Alto aproximado de una fila (px); cada fila se mide al pintarla. */
  estimateSize: number
  overscan?: number
}) {
  const enabled = count >= VIRTUAL_ROWS_FROM
  /** Elemento que marca dónde empiezan las filas (el `<tbody>`). */
  const anchor = useRef<T>(null)
  const [scrollMargin, setScrollMargin] = useState(0)

  // Distancia del inicio de las filas al inicio del contenido de `#app-scroll`.
  useLayoutEffect(() => {
    const el = anchor.current
    const scroller = el?.closest<HTMLElement>('#app-scroll')
    if (!enabled || !el || !scroller) return
    const top =
      el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
    if (Math.abs(top - scrollMargin) > 1) setScrollMargin(top)
  })

  const virtualizer = useVirtualizer({
    count,
    enabled,
    getScrollElement: () => anchor.current?.closest<HTMLElement>('#app-scroll') ?? null,
    estimateSize: () => estimateSize,
    overscan,
    scrollMargin,
  })

  if (!enabled) return { anchor, rows: null, padTop: 0, padBottom: 0, measure: undefined }
  const rows = virtualizer.getVirtualItems()
  const first = rows[0]
  const last = rows.at(-1)
  return {
    anchor,
    rows,
    padTop: first ? first.start - scrollMargin : 0,
    padBottom: last ? Math.max(0, virtualizer.getTotalSize() - (last.end - scrollMargin)) : 0,
    /** `ref` de cada fila pintada (con `data-index`): mide su alto real. */
    measure: virtualizer.measureElement,
  }
}
