import { useEffect } from 'react'
import { createLocalList, isoOf, uuidOf } from './local-list'

/*
 * "Vistos recientemente": las últimas fichas públicas abiertas en ESTE navegador. Misma
 * lista local que los guardados (`local-list.ts`). Solo `{ id, viewedAt }`: nada más sale de la
 * ficha (la fila del portal pinta con lo que la API publica hoy) y nada sale del navegador salvo
 * los ids que se mandan a `GET /public/portal/saved` para saber cuáles siguen publicados.
 */

export const VIEWED_STORAGE_KEY = 'arm:vistos:v1'
export const VIEWED_LIMIT = 12

export interface ViewedEntry {
  id: string
  /** ISO 8601. */
  viewedAt: string
}

function sanitize(raw: unknown): ViewedEntry | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const id = uuidOf(r.id)
  const viewedAt = isoOf(r.viewedAt)
  return id && viewedAt ? { id, viewedAt } : null
}

const list = createLocalList<ViewedEntry>({
  key: VIEWED_STORAGE_KEY,
  limit: VIEWED_LIMIT,
  sanitize,
  dateOf: (e) => e.viewedAt,
})

export const getViewed = list.get
export const useViewedEntries = list.useList
export const resetViewedStoreForTests = list.reset

/** Registra una ficha abierta: pasa al principio (sin duplicados) y se conservan las 12 últimas. */
export function recordView(id: string, now = new Date()) {
  const key = uuidOf(id)
  if (!key) return
  list.commit([{ id: key, viewedAt: now.toISOString() }, ...list.get().filter((e) => e.id !== key)])
}

/** Quita del historial los que ya no están publicados. */
export function forgetViewed(ids: readonly string[]) {
  const gone = new Set(ids.map((id) => id.toLowerCase()))
  const current = list.get()
  if (current.some((e) => gone.has(e.id))) list.commit(current.filter((e) => !gone.has(e.id)))
}

/** Borra el historial y devuelve lo que había (para "Deshacer"). */
export function clearViewed(): readonly ViewedEntry[] {
  const before = list.get()
  list.commit([])
  return before
}

/** "Deshacer": vuelve a poner lo borrado sin perder lo visto mientras tanto. */
export function restoreViewed(entries: readonly ViewedEntry[]) {
  list.commit([...list.get(), ...entries])
}

/** Registra la ficha al abrirla (una vez por inmueble y montaje). */
export function useRecordView(id: string) {
  useEffect(() => {
    recordView(id)
  }, [id])
}
