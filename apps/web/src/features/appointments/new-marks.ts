import type { AppointmentUnseenItem } from '@inmobiliaria/contracts'
import { useSyncExternalStore } from 'react'

/*
 * Marcas «Nueva» de las citas DURANTE una visita a Citas. Al entrar, el contador del menú
 * se pone en 0 (la marca «visto hasta» del servidor avanza), pero las tarjetas siguen mostrando
 * qué llegó y quién lo hizo hasta que la persona sale de Citas (lista, ficha y formularios cuentan
 * como la misma visita). Vive solo en memoria de la pestaña.
 */

const marks = new Map<string, AppointmentUnseenItem>()
const listeners = new Set<() => void>()

const emit = () => {
  for (const fn of listeners) fn()
}

export function addAppointmentMarks(items: readonly AppointmentUnseenItem[]) {
  let changed = false
  for (const item of items) {
    const prev = marks.get(item.id)
    if (prev && prev.at >= item.at) continue
    marks.set(item.id, item)
    changed = true
  }
  if (changed) emit()
}

export function clearAppointmentMarks() {
  if (marks.size === 0) return
  marks.clear()
  emit()
}

function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => void listeners.delete(fn)
}

/** La marca «Nueva» de una cita en esta visita (o `undefined`). */
export function useAppointmentMark(id: string): AppointmentUnseenItem | undefined {
  return useSyncExternalStore(
    subscribe,
    () => marks.get(id),
    () => undefined,
  )
}
