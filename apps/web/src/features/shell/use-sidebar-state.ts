import { useCallback, useSyncExternalStore } from 'react'

const KEY = 'inmo-sidebar-collapsed'
const listeners = new Set<() => void>()

function read(): boolean {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

let collapsed = typeof window === 'undefined' ? false : read()

function subscribe(l: () => void) {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** Estado colapsado del sidebar de escritorio, persistido en localStorage. */
export function useSidebarCollapsed() {
  const value = useSyncExternalStore(
    subscribe,
    () => collapsed,
    () => false,
  )
  const setCollapsed = useCallback((next: boolean) => {
    collapsed = next
    try {
      localStorage.setItem(KEY, next ? '1' : '0')
    } catch {
      // sin persistencia
    }
    for (const l of listeners) l()
  }, [])
  const toggle = useCallback(() => setCollapsed(!collapsed), [setCollapsed])
  return { collapsed: value, setCollapsed, toggle }
}
