import type { PropertyType } from '@inmobiliaria/contracts'
import { createLocalList, isoOf, uuidOf } from './local-list'

/*
 * "Guardados" del portal: favoritos SIN cuenta, solo en este navegador. Lista local
 * (`local-list.ts`: try/catch, sincronía entre pestañas, vacía al hidratar) que leen el corazón de
 * cada tarjeta, el de la ficha, el contador de la cabecera y la página `/guardados`.
 *  - Clave versionada; lista de `{ id, slug, savedAt, snap }`, la más reciente primero, máx. 100.
 *  - `snap` = instantánea MÍNIMA para pintar al instante y para lo que ya no está publicado
 *    (título, tipo, zona, ciudad, portada). Sin precio a propósito: el precio solo se pinta con lo
 *    que la API entrega HOY (si la inmobiliaria lo ocultó, no puede reaparecer desde aquí).
 */

export const SAVED_STORAGE_KEY = 'arm:guardados:v1'
/** Máximo de guardados (= `SAVED_MAX` de contracts; aquí sin importar Zod). */
export const SAVED_LIMIT = 100

export interface SavedSnapshot {
  title: string
  propertyType: PropertyType | null
  zone: string | null
  city: string | null
  /** Miniatura de la portada (URL pública). */
  cover: string | null
}

export interface SavedEntry {
  id: string
  /** Inmobiliaria (para el enlace a la ficha). */
  slug: string
  /** ISO 8601. */
  savedAt: string
  snap: SavedSnapshot
}

export type SavedInput = Omit<SavedEntry, 'savedAt'>

const text = (v: unknown, max: number): string | null =>
  typeof v === 'string' && v.trim() ? v.slice(0, max) : null

/** Una entrada leída del almacenamiento (puede venir de otra versión o manipulada) o `null`. */
function sanitize(raw: unknown): SavedEntry | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const snap = (r.snap && typeof r.snap === 'object' ? r.snap : {}) as Record<string, unknown>
  const id = uuidOf(r.id)
  const slug = text(r.slug, 63)
  const savedAt = isoOf(r.savedAt)
  if (!id || !slug || !savedAt) return null
  const cover = text(snap.cover, 2048)
  return {
    id,
    slug,
    savedAt,
    snap: {
      title: text(snap.title, 300) ?? 'Inmueble',
      propertyType: (text(snap.propertyType, 40) as PropertyType | null) ?? null,
      zone: text(snap.zone, 200),
      city: text(snap.city, 200),
      // Solo rutas del propio sitio o https (nunca `javascript:` ni `data:`).
      cover: cover && /^(\/(?!\/)|https:\/\/)/.test(cover) ? cover : null,
    },
  }
}

const list = createLocalList<SavedEntry>({
  key: SAVED_STORAGE_KEY,
  limit: SAVED_LIMIT,
  sanitize,
  dateOf: (e) => e.savedAt,
})

export const parseSaved = list.parse
export const getSaved = list.get
export const isSaved = list.has
export const resetSavedStoreForTests = list.reset
export const useSavedEntries = list.useList
export const useIsSaved = list.useHas
export const useSavedCount = list.useCount

export type SaveResult = 'saved' | 'removed' | 'full'

/** Guarda o quita. `full` = ya hay 100 (no se descarta ninguno sin que la persona lo decida). */
export function toggleSaved(input: SavedInput, now = new Date()): SaveResult {
  const current = list.get()
  const id = input.id.toLowerCase()
  if (list.has(id)) {
    list.commit(current.filter((e) => e.id !== id))
    return 'removed'
  }
  if (current.length >= SAVED_LIMIT) return 'full'
  list.commit([{ ...input, id, savedAt: now.toISOString() }, ...current])
  return 'saved'
}

export function removeSaved(id: string) {
  const key = id.toLowerCase()
  if (list.has(key)) list.commit(list.get().filter((e) => e.id !== key))
}

/** Vuelve a poner lo quitado ("Deshacer"), cada uno en su sitio por fecha y sin pasar de 100. */
export function restoreSaved(removed: SavedEntry | readonly SavedEntry[]) {
  const back = (Array.isArray(removed) ? removed : [removed]) as readonly SavedEntry[]
  const missing = back.filter((e) => !list.has(e.id))
  if (missing.length > 0) list.commit([...list.get(), ...missing])
}

export function clearSaved() {
  list.commit([])
}
