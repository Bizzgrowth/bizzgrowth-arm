import { useCallback, useState } from 'react'
import type { PaneLimits } from './components/pane-splitter'

/*
 * Anchos de las columnas de la bandeja, recordados POR USUARIO en este navegador
 * (`localStorage`, con try/catch: en modo privado o sin almacenamiento se usan los valores por
 * defecto). Solo es una preferencia visual: nunca datos del cliente.
 */

export const LIST_LIMITS: PaneLimits = { min: 280, max: 560, initial: 360 }
export const PANEL_LIMITS: PaneLimits = { min: 300, max: 520, initial: 360 }

export interface PaneWidths {
  list: number
  panel: number
}

const keyFor = (userId: string | undefined) => `inmo-inbox-panes:${userId ?? 'anon'}`
const clamp = (v: unknown, l: PaneLimits) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(l.max, Math.max(l.min, v)) : l.initial

export function readPaneWidths(userId: string | undefined): PaneWidths {
  try {
    const raw = window.localStorage.getItem(keyFor(userId))
    const v = raw ? (JSON.parse(raw) as Partial<PaneWidths>) : {}
    return { list: clamp(v.list, LIST_LIMITS), panel: clamp(v.panel, PANEL_LIMITS) }
  } catch {
    return { list: LIST_LIMITS.initial, panel: PANEL_LIMITS.initial }
  }
}

export function writePaneWidths(userId: string | undefined, w: PaneWidths) {
  try {
    window.localStorage.setItem(keyFor(userId), JSON.stringify(w))
  } catch {
    // Sin almacenamiento: el ancho vale solo para esta visita.
  }
}

export function usePaneWidths(userId: string | undefined) {
  const [widths, setWidths] = useState<PaneWidths>(() => readPaneWidths(userId))
  const set = useCallback((key: keyof PaneWidths, value: number) => {
    setWidths((w) => (w[key] === value ? w : { ...w, [key]: value }))
  }, [])
  const commit = useCallback(
    (key: keyof PaneWidths, value: number) => {
      setWidths((w) => {
        const next = { ...w, [key]: value }
        writePaneWidths(userId, next)
        return next
      })
    },
    [userId],
  )
  return { widths, set, commit }
}
