import type { Property } from '@inmobiliaria/contracts'

/**
 * Mínimo de fotos para considerar una propiedad lista para publicar (regla de v1). Los
 * contratos no exponen un mínimo por tenant: la API acepta 0..50, así que aquí es un aviso,
 * no un bloqueo.
 */
export const MIN_IMAGES = 3

type CompletenessInput = Pick<
  Property,
  'title' | 'price' | 'rentPrice' | 'operationType' | 'isForRent' | 'zone' | 'images' | 'ownerId'
>

export interface CompletenessResult {
  percent: number
  complete: boolean
  missing: string[]
}

/** Campos que hacen "publicable" a un inmueble (mismos criterios que v1). */
export function propertyCompleteness(p: CompletenessInput): CompletenessResult {
  const rent = p.operationType === 'rent' || p.isForRent
  const checks: [boolean, string][] = [
    [p.title.trim().length >= 5, 'Título'],
    [rent ? (p.rentPrice ?? 0) > 0 || p.price > 0 : p.price > 0, 'Precio'],
    [(p.zone ?? '').trim().length >= 2, 'Zona o barrio'],
    [p.images.length >= MIN_IMAGES, `Mínimo ${MIN_IMAGES} fotos`],
    [!!p.ownerId, 'Propietario'],
  ]
  const done = checks.filter(([ok]) => ok).length
  return {
    percent: Math.round((done / checks.length) * 100),
    complete: done === checks.length,
    missing: checks.filter(([ok]) => !ok).map(([, label]) => label),
  }
}

/** Precio principal según la operación (arriendo → canon mensual). */
export function displayPrice(p: Pick<Property, 'price' | 'rentPrice' | 'operationType'>): {
  value: number | null
  suffix: string
} {
  if (p.operationType === 'rent') return { value: p.rentPrice ?? (p.price || null), suffix: '/mes' }
  return { value: p.price || null, suffix: '' }
}
