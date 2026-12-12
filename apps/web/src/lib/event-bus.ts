import { useEffect, useRef, useSyncExternalStore } from 'react'
import { buildUrl } from './api-client'

/*
 * Bus de eventos en vivo: UNA sola conexión SSE (`GET /api/v1/events`) por pestaña para
 * todo el panel, compartida por todas las pantallas que escuchan. Cada pantalla se suscribe a los
 * tipos de evento que le interesan con `useEventBus`; la conexión se abre con el primer suscriptor
 * y se cierra con el último (al cerrar sesión se desmonta el panel y no queda nada abierto).
 *  - Reconexión con backoff exponencial (máx. 30 s) y, en cada REAPERTURA, `onReconnect` a todos
 *    los suscriptores para que se pongan al día con lo perdido durante el corte.
 *  - Con la pestaña oculta la conexión se cierra, salvo que algún suscriptor pida `background`
 *    (el sonido y el aviso de la pestaña, montados en el marco de la app).
 *  - La redacción por rol la hace la API (solo llegan los eventos que el rol ve, ya redactados):
 *    el bus no añade ni quita nada.
 */

export type EventBusStatus = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed'

export interface EventBusMessage<T = unknown> {
  event: string
  data: T
  id: string
}

interface Subscriber {
  events: readonly string[]
  background: boolean
  onEvent: (message: EventBusMessage) => void
  onReconnect: () => void
}

const PATH = '/v1/events'
const MAX_BACKOFF_MS = 30_000

const subscribers = new Set<Subscriber>()
/** Cuántos suscriptores escuchan cada tipo de evento (el oyente SSE vive mientras haya alguno). */
const names = new Map<string, number>()
const statusListeners = new Set<() => void>()
let status: EventBusStatus = 'idle'
let source: EventSource | undefined
let retryTimer: ReturnType<typeof setTimeout> | undefined
let attempts = 0
/** Ya abrió alguna vez en esta sesión: la próxima apertura viene tras un hueco. */
let opened = false
let watchingVisibility = false

function setStatus(next: EventBusStatus) {
  if (status === next) return
  status = next
  for (const fn of statusListeners) fn()
}

function parseData(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}

function dispatch(e: MessageEvent<string>) {
  const message = { event: e.type, data: parseData(e.data), id: e.lastEventId }
  for (const sub of [...subscribers]) {
    if (sub.events.includes(e.type)) sub.onEvent(message)
  }
}

function close() {
  if (retryTimer) clearTimeout(retryTimer)
  retryTimer = undefined
  if (!source) return
  for (const name of names.keys()) source.removeEventListener(name, dispatch)
  source.close()
  source = undefined
}

function connect() {
  close()
  setStatus(attempts === 0 && !opened ? 'connecting' : 'reconnecting')
  const es = new EventSource(buildUrl(PATH), { withCredentials: true })
  source = es
  for (const name of names.keys()) es.addEventListener(name, dispatch)
  es.onopen = () => {
    attempts = 0
    setStatus('open')
    if (opened) for (const sub of [...subscribers]) sub.onReconnect()
    opened = true
  }
  es.onerror = () => {
    if (source !== es) return
    // Si el navegador ya está reintentando (CONNECTING) lo dejamos; si cerró, reintentamos nosotros.
    setStatus('reconnecting')
    if (es.readyState !== EventSource.CLOSED) return
    attempts += 1
    retryTimer = setTimeout(connect, Math.min(1000 * 2 ** attempts, MAX_BACKOFF_MS))
  }
}

const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden'

/** Abre o cierra la conexión según los suscriptores y la visibilidad de la pestaña. */
function sync() {
  const wanted = subscribers.size > 0 && (!hidden() || [...subscribers].some((s) => s.background))
  if (wanted) {
    if (!source && !retryTimer) {
      if (status === 'closed') attempts = 0
      connect()
    }
    return
  }
  close()
  if (subscribers.size === 0) {
    opened = false
    attempts = 0
  }
  setStatus('closed')
}

function watchVisibility() {
  if (watchingVisibility || typeof document === 'undefined') return
  watchingVisibility = true
  document.addEventListener('visibilitychange', sync)
}

/** Suscripción directa (fuera de React). Devuelve cómo darse de baja. */
export function subscribeEventBus(sub: Subscriber): () => void {
  if (typeof EventSource === 'undefined') return () => {}
  subscribers.add(sub)
  for (const name of sub.events) {
    const n = names.get(name) ?? 0
    names.set(name, n + 1)
    if (n === 0) source?.addEventListener(name, dispatch)
  }
  watchVisibility()
  sync()
  return () => {
    if (!subscribers.delete(sub)) return
    for (const name of sub.events) {
      const n = (names.get(name) ?? 1) - 1
      if (n > 0) names.set(name, n)
      else {
        names.delete(name)
        source?.removeEventListener(name, dispatch)
      }
    }
    sync()
  }
}

const subscribeStatus = (fn: () => void) => {
  statusListeners.add(fn)
  return () => void statusListeners.delete(fn)
}
const getStatus = () => status

export interface UseEventBusOptions<T> {
  /** Tipos de evento SSE (`event:` del servidor) que escucha esta pantalla. */
  events: readonly string[]
  enabled?: boolean
  onEvent?: (message: EventBusMessage<T>) => void
  /** La conexión se REABRIÓ (corte de red o vuelta a la pestaña): volver a pedir los datos. */
  onReconnect?: () => void
  /** Mantener la conexión con la pestaña oculta (sonido y aviso de la pestaña). */
  background?: boolean
}

/**
 * Escucha eventos del bus mientras el componente está montado:
 *
 * ```ts
 * useEventBus({
 *   events: ['escalation.created'],
 *   onEvent: () => queryClient.invalidateQueries({ queryKey: queryKeys.escalations.all }),
 * })
 * ```
 */
export function useEventBus<T = unknown>(options: UseEventBusOptions<T>) {
  const { events, enabled = true, background = false } = options
  const onEventRef = useRef(options.onEvent)
  onEventRef.current = options.onEvent
  const onReconnectRef = useRef(options.onReconnect)
  onReconnectRef.current = options.onReconnect
  const eventsKey = events.join('|')

  useEffect(() => {
    if (!enabled) return
    return subscribeEventBus({
      events: eventsKey.split('|'),
      background,
      onEvent: (m) => onEventRef.current?.(m as EventBusMessage<T>),
      onReconnect: () => onReconnectRef.current?.(),
    })
  }, [enabled, eventsKey, background])

  return { status: useSyncExternalStore(subscribeStatus, getStatus, getStatus) }
}
