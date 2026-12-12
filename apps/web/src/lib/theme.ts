import { useCallback, useSyncExternalStore } from 'react'

export type Theme = 'light' | 'dark' | 'system'
export type ResolvedTheme = 'light' | 'dark'

/** Debe coincidir con la clave usada en public/theme-init.js. */
export const THEME_STORAGE_KEY = 'inmo-theme'

const listeners = new Set<() => void>()
const darkQuery = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : undefined

/**
 * Tema elegido por la persona. Sin elección guardada (o sin almacenamiento) es CLARO: la página
 * se ve igual en todos los equipos (decisión del usuario). Solo si la persona elige
 * «Sistema» a mano se sigue `prefers-color-scheme`.
 */
function readStored(): Theme {
  try {
    const v = localStorage.getItem(THEME_STORAGE_KEY)
    return v === 'dark' || v === 'system' || v === 'light' ? v : 'light'
  } catch {
    return 'light'
  }
}

let current: Theme = typeof window === 'undefined' ? 'light' : readStored()

export function resolveTheme(theme: Theme): ResolvedTheme {
  if (theme === 'system') return darkQuery()?.matches ? 'dark' : 'light'
  return theme
}

function apply(theme: Theme) {
  document.documentElement.classList.toggle('dark', resolveTheme(theme) === 'dark')
}

function emit() {
  for (const l of listeners) l()
}

interface SetThemeOptions {
  /** Punto de origen (px) para la revelación circular con View Transitions. */
  origin?: { x: number; y: number }
}

export function setTheme(theme: Theme, { origin }: SetThemeOptions = {}) {
  current = theme
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme)
  } catch {
    // Almacenamiento no disponible: el tema vale solo para esta sesión.
  }
  const root = document.documentElement
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  const changes = (resolveTheme(theme) === 'dark') !== root.classList.contains('dark')

  if (!changes || reduce || typeof document.startViewTransition !== 'function') {
    apply(theme)
    emit()
    return
  }

  const x = origin?.x ?? window.innerWidth / 2
  const y = origin?.y ?? 0
  const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y))
  root.style.setProperty('--vt-x', `${x}px`)
  root.style.setProperty('--vt-y', `${y}px`)
  root.style.setProperty('--vt-r', `${radius}px`)
  root.classList.add('vt-theme')
  const transition = document.startViewTransition(() => {
    apply(theme)
    emit()
  })
  transition.finished.finally(() => root.classList.remove('vt-theme'))
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  const mq = darkQuery()
  const onSystem = () => {
    if (current === 'system') {
      apply('system')
      emit()
    }
  }
  mq?.addEventListener('change', onSystem)
  return () => {
    listeners.delete(listener)
    mq?.removeEventListener('change', onSystem)
  }
}

export function useTheme() {
  const theme = useSyncExternalStore(
    subscribe,
    () => current,
    () => 'light' as Theme,
  )
  const resolvedTheme = resolveTheme(theme)
  const toggle = useCallback(
    (opts?: SetThemeOptions) => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark', opts),
    [resolvedTheme],
  )
  return { theme, resolvedTheme, setTheme, toggle }
}
