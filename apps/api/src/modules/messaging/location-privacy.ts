import type { LocationPrecision } from '@inmobiliaria/contracts'
import { and, eq, inArray, isNotNull, ne, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { appointments, properties } from '../../db/schema'
import { isUuid } from './property-availability'

/*
 * Ubicación aproximada en el asistente. Misma regla que el portal público:
 *
 *  - `location_precision = 'exact'`: la dirección se puede dar (búsqueda, citas, respuestas).
 *  - `location_precision = 'approximate'` (por defecto): el asistente NUNCA da la dirección
 *    exacta; solo barrio/zona y ciudad. La dirección exacta se comparte únicamente cuando la
 *    visita de ESE cliente a ESA propiedad está CONFIRMADA (`appointments.status = 'confirmed'`,
 *    que pone el asesor desde el panel o el propietario con el botón "Confirmar visita").
 *    Agendada, pendiente de aprobación, cancelada o realizada NO cuentan.
 *
 * Barreras: de ORIGEN (el bot-gateway y el contexto del turno no entregan la dirección a la IA)
 * y de SALIDA (`output-filter.ts` enmascara la dirección de una propiedad aproximada y cualquier
 * texto con forma de dirección que no esté permitido). Los avisos automáticos al cliente
 * (recordatorios) aplican la misma regla; la confirmación del asesor es la que lleva la dirección.
 */

export interface PropertyLocation {
  id: string
  precision: LocationPrecision
  address: string | null
  zone: string | null
  city: string | null
  /** El lead tiene una visita CONFIRMADA a esta propiedad. */
  confirmedVisit: boolean
}

/** ¿Se puede dar la dirección exacta de esta propiedad a este cliente? */
export const canShareAddress = (loc: Pick<PropertyLocation, 'precision' | 'confirmedVisit'>) =>
  loc.precision === 'exact' || loc.confirmedVisit

/** Dirección que puede salir hacia el cliente (null = solo zona y ciudad). */
export function shareableAddress(
  loc: Pick<PropertyLocation, 'precision' | 'confirmedVisit' | 'address'>,
): string | null {
  const address = loc.address?.trim()
  return address && canShareAddress(loc) ? address : null
}

/** "Chapinero, Bogotá" (lo que se dice en vez de la dirección). */
export function approximateLabel(zone: string | null | undefined, city: string | null | undefined) {
  return [zone?.trim(), city?.trim()].filter(Boolean).join(', ')
}

const asPrecision = (v: string): LocationPrecision => (v === 'exact' ? 'exact' : 'approximate')

/** Propiedades (con visita confirmada) que este lead tiene en el tenant. */
async function confirmedPropertyIds(tx: Tx, tenantId: string, leadId: string | null) {
  if (!leadId) return new Set<string>()
  const rows = await tx
    .select({ propertyId: appointments.propertyId })
    .from(appointments)
    .where(
      and(
        eq(appointments.tenantId, tenantId),
        eq(appointments.leadId, leadId),
        eq(appointments.status, 'confirmed'),
        isNotNull(appointments.propertyId),
      ),
    )
  return new Set(rows.map((r) => r.propertyId).filter((id): id is string => Boolean(id)))
}

/** Ubicación (y si se puede compartir) de cada propiedad del tenant pedida. */
export async function propertyLocations(
  tx: Tx,
  tenantId: string,
  ids: Iterable<string | null | undefined>,
  leadId: string | null,
): Promise<Map<string, PropertyLocation>> {
  const unique = [...new Set([...ids].filter(isUuid))]
  if (unique.length === 0) return new Map()
  // En serie: misma transacción (una conexión).
  const rows = await tx
    .select({
      id: properties.id,
      precision: properties.locationPrecision,
      address: properties.address,
      zone: properties.zone,
      city: properties.city,
    })
    .from(properties)
    .where(and(eq(properties.tenantId, tenantId), inArray(properties.id, unique)))
  const confirmed = await confirmedPropertyIds(tx, tenantId, leadId)
  return new Map(
    rows.map((r) => [
      r.id,
      {
        id: r.id,
        precision: asPrecision(r.precision),
        address: r.address,
        zone: r.zone,
        city: r.city,
        confirmedVisit: confirmed.has(r.id),
      },
    ]),
  )
}

/**
 * Direcciones del tenant para el filtro de salida de un turno: `private` = de propiedades
 * aproximadas sin visita confirmada de este lead (nunca salen); `allowed` = exactas o con
 * visita confirmada (sí pueden salir aunque tengan forma de dirección).
 */
export async function addressRulesForLead(
  tx: Tx,
  tenantId: string,
  leadId: string | null,
  limit = 5000,
): Promise<{ private: string[]; allowed: string[] }> {
  const rows = await tx
    .select({
      id: properties.id,
      precision: properties.locationPrecision,
      address: properties.address,
    })
    .from(properties)
    .where(
      and(
        eq(properties.tenantId, tenantId),
        isNotNull(properties.address),
        ne(sql`btrim(${properties.address})`, ''),
      ),
    )
    .limit(limit)
  const confirmed = await confirmedPropertyIds(tx, tenantId, leadId)
  const out = { private: [] as string[], allowed: [] as string[] }
  for (const r of rows) {
    const address = r.address?.trim()
    if (!address) continue
    const share = canShareAddress({
      precision: asPrecision(r.precision),
      confirmedVisit: confirmed.has(r.id),
    })
    ;(share ? out.allowed : out.private).push(address)
  }
  return out
}
