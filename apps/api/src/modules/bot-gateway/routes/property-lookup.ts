import { and, desc, eq, type SQL, sql } from 'drizzle-orm'
import type { Tx } from '../../../db/client'
import { properties } from '../../../db/schema'
import { botPropertyStatus, isAvailableStatus } from '../../messaging/property-availability'

/*
 * Búsqueda de inmuebles por número o nombre. Los clientes y el equipo nombran los inmuebles
 * por su número («el 305», «el 101») o por el conjunto («Reserva del Molino»), casi nunca por la
 * referencia exacta («HZ-305»). Antes `get-property` comparaba IGUAL con `property_code` y la IA
 * respondía «no tengo registro del 305».
 *
 * - `searchTerms`: palabras buscables del texto del cliente (minúsculas, sin tildes, solo a-z y
 *   0-9, sin palabras de relleno como «el», «apto» o «número»). Al quedar solo [a-z0-9] ningún
 *   término puede inyectar SQL ni un patrón (además todo va como parámetro).
 * - `resolvePropertyCode`: la referencia exacta como antes; si no existe, cada término como
 *   PALABRA COMPLETA del título o de la referencia («305» encuentra «HZ-305» y «Apartamento 305
 *   Reserva del Molino», no «3050»). Una sola ACTIVA → esa; varias → la lista para elegir (solo
 *   activas: regla del portal); ninguna activa pero sí una vendida/retirada → no disponible (lo
 *   mismo que con la referencia exacta); nada → no existe (mismo 404).
 */

/** Palabras que no identifican un inmueble (el cliente las escribe alrededor del número). */
const FILLER = new Set([
  'el',
  'la',
  'los',
  'las',
  'lo',
  'un',
  'una',
  'de',
  'del',
  'al',
  'en',
  'y',
  'o',
  'con',
  'que',
  'apto',
  'apt',
  'apartamento',
  'apartamentos',
  'aparta',
  'inmueble',
  'propiedad',
  'unidad',
  'numero',
  'num',
  'nro',
  'no',
  'ref',
  'referencia',
  'codigo',
  'cod',
])
const MAX_TERMS = 6
const MAX_TERM_LENGTH = 40
export const MAX_MATCHES = 5

/** Palabras buscables del texto (sin tildes ni mayúsculas; solo [a-z0-9]). */
export function searchTerms(text: string | null | undefined): string[] {
  const words =
    (text ?? '')
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .match(/[a-z0-9]+/g) ?? []
  const out: string[] = []
  for (const w of words) {
    if (FILLER.has(w) || w.length > MAX_TERM_LENGTH) continue
    if (w.length < 2 && !/\d/.test(w)) continue
    if (!out.includes(w)) out.push(w)
    if (out.length >= MAX_TERMS) break
  }
  return out
}

export interface PropertyMatch {
  id: string
  property_code: string | null
  title: string
  zone: string | null
  city: string
  price: string
  rent_price: string | null
  operation_type: string
  bedrooms: number | null
  total_area: string | null
}

export type PropertyRef =
  | { kind: 'id'; id: string }
  | { kind: 'many'; matches: PropertyMatch[]; total: number }
  | { kind: 'unavailable'; status: string }
  | { kind: 'none' }

/** Cada término como palabra completa del título o de la referencia (normalizados). */
function wordMatches(terms: string[]): SQL[] {
  const haystack = sql`public.search_normalize(coalesce(${properties.title}, '') || ' ' || coalesce(${properties.propertyCode}, ''))`
  return terms.map((t) => sql`${haystack} ~ ${`\\m${t}\\M`}::text`)
}

/** Resuelve la referencia que dio la IA (exacta o por número/nombre). */
export async function resolvePropertyCode(
  tx: Tx,
  tenantId: string,
  code: string,
): Promise<PropertyRef> {
  const [exact] = await tx
    .select({ id: properties.id })
    .from(properties)
    .where(and(eq(properties.tenantId, tenantId), eq(properties.propertyCode, code)))
    .limit(1)
  if (exact) return { kind: 'id', id: exact.id }
  const terms = searchTerms(code)
  if (terms.length === 0) return { kind: 'none' }
  const rows = await tx
    .select({
      id: properties.id,
      property_code: properties.propertyCode,
      title: properties.title,
      zone: properties.zone,
      city: properties.city,
      price: properties.price,
      rent_price: properties.rentPrice,
      operation_type: properties.operationType,
      bedrooms: properties.bedrooms,
      total_area: properties.totalArea,
      status: botPropertyStatus,
    })
    .from(properties)
    .where(and(eq(properties.tenantId, tenantId), ...wordMatches(terms)))
    .orderBy(desc(properties.isFeatured), desc(properties.createdAt), desc(properties.id))
    .limit(20)
  const active = rows.filter((r) => isAvailableStatus(r.status))
  const [first] = active
  if (first && active.length === 1) return { kind: 'id', id: first.id }
  if (active.length > 1) {
    const matches = active.slice(0, MAX_MATCHES).map(({ status: _s, ...m }) => m)
    return { kind: 'many', matches, total: active.length }
  }
  const [gone] = rows
  return gone ? { kind: 'unavailable', status: gone.status } : { kind: 'none' }
}
