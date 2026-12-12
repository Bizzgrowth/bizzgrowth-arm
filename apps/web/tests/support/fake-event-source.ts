/*
 * EventSource falso para las pruebas del tiempo real: cuenta las conexiones abiertas,
 * guarda los oyentes por tipo y deja abrir, cortar y emitir eventos desde la prueba.
 */

type Listener = (e: MessageEvent<string>) => void

export class FakeEventSource {
  static instances: FakeEventSource[] = []
  static readonly CLOSED = 2
  readyState = 0
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  closed = false
  listeners = new Map<string, Set<Listener>>()
  constructor(
    readonly url: string,
    readonly init?: EventSourceInit,
  ) {
    FakeEventSource.instances.push(this)
  }
  /** Conexiones que siguen abiertas (no cerradas por el código). */
  static live() {
    return FakeEventSource.instances.filter((s) => !s.closed)
  }
  addEventListener(name: string, fn: Listener) {
    this.listeners.set(name, (this.listeners.get(name) ?? new Set()).add(fn))
  }
  removeEventListener(name: string, fn: Listener) {
    this.listeners.get(name)?.delete(fn)
  }
  close() {
    this.closed = true
    this.readyState = 2
  }
  open() {
    this.readyState = 1
    this.onopen?.()
  }
  drop() {
    this.readyState = 2
    this.onerror?.()
  }
  /** Emite `data` tal cual (JSON) como evento `type`. */
  emit(type: string, data: unknown) {
    const e = new MessageEvent(type, { data: JSON.stringify(data), lastEventId: 'e1' })
    for (const fn of this.listeners.get(type) ?? []) fn(e)
  }
  /** Emite un evento con el sobre de la API (`{ type, data }`). */
  emitEvent(type: string, data: unknown) {
    this.emit(type, { type, data })
  }
}
