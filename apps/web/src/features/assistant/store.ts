import { useSyncExternalStore } from 'react'

/*
 * Estado global mínimo del asistente IA flotante (sin dependencias: viaja con la burbuja).
 * Abierto/cerrado y tamaño se recuerdan por navegador; `unread` marca una respuesta que llegó
 * con el chat cerrado. La conversación vive en el componente del chat (montado una vez en el
 * layout) y en la API, así que navegar o cerrar no la pierde.
 */

export type AssistantSize = 'normal' | 'expanded'

export interface AssistantState {
  open: boolean
  size: AssistantSize
  unread: boolean
  /** Se pidió abrir alguna vez: a partir de ahí el chat (diferido) queda montado. */
  loaded: boolean
}

export const ASSISTANT_STORAGE_KEY = 'inmo-assistant'
/** Id del contenedor de la ventana (lo usa `aria-controls` de la burbuja). */
export const ASSISTANT_WINDOW_ID = 'asistente-ia'
/** Id del lanzador (el foco vuelve aquí al cerrar). */
export const ASSISTANT_LAUNCHER_ID = 'asistente-ia-lanzador'

function readStored(): Pick<AssistantState, 'open' | 'size'> {
  try {
    const raw = window.localStorage.getItem(ASSISTANT_STORAGE_KEY)
    if (!raw) return { open: false, size: 'normal' }
    const parsed = JSON.parse(raw) as { open?: unknown; size?: unknown }
    return {
      open: parsed.open === true,
      size: parsed.size === 'expanded' ? 'expanded' : 'normal',
    }
  } catch {
    return { open: false, size: 'normal' }
  }
}

function persist(next: AssistantState) {
  try {
    window.localStorage.setItem(
      ASSISTANT_STORAGE_KEY,
      JSON.stringify({ open: next.open, size: next.size }),
    )
  } catch {
    // Sin almacenamiento (modo privado): solo dura la pestaña.
  }
}

let state: AssistantState | null = null
const listeners = new Set<() => void>()

function current(): AssistantState {
  if (!state) {
    const stored =
      typeof window === 'undefined' ? { open: false, size: 'normal' as const } : readStored()
    state = { ...stored, unread: false, loaded: stored.open }
  }
  return state
}

function set(patch: Partial<AssistantState>) {
  const prev = current()
  const next = { ...prev, ...patch }
  if (
    next.open === prev.open &&
    next.size === prev.size &&
    next.unread === prev.unread &&
    next.loaded === prev.loaded
  ) {
    return
  }
  state = next
  if (next.open !== prev.open || next.size !== prev.size) persist(next)
  for (const l of listeners) l()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const getAssistantState = current

export function openAssistant() {
  set({ open: true, loaded: true, unread: false })
}

export function closeAssistant() {
  // Si el foco estaba dentro de la ventana, vuelve a la burbuja (antes de que quede inerte).
  const win = document.getElementById(ASSISTANT_WINDOW_ID)
  if (win?.contains(document.activeElement)) {
    document.getElementById(ASSISTANT_LAUNCHER_ID)?.focus({ preventScroll: true })
  }
  set({ open: false })
}

export function toggleAssistant() {
  if (current().open) closeAssistant()
  else openAssistant()
}

export function setAssistantSize(size: AssistantSize) {
  set({ size })
}

/** Llegó una respuesta: si el chat está cerrado, la burbuja muestra la insignia de no leído. */
export function notifyAssistantReply() {
  if (!current().open) set({ unread: true })
}

/** Solo para pruebas: vuelve al estado inicial (relee el almacenamiento). */
export function resetAssistantStore() {
  state = null
  for (const l of listeners) l()
}

const SERVER_STATE: AssistantState = { open: false, size: 'normal', unread: false, loaded: false }

export function useAssistantState<T>(select: (s: AssistantState) => T): T {
  return useSyncExternalStore(
    subscribe,
    () => select(current()),
    () => select(SERVER_STATE),
  )
}
