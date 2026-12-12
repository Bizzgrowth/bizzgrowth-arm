import type { ExcludedContactSource } from '@inmobiliaria/contracts'
import { and, eq, inArray, ne, or, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { excludedContacts, leads, owners, properties, users } from '../../db/schema'
import { contactHashes } from '../data-rights/contact-hash'
import { propertyTextKey } from './rows-entities'

/*
 * Lo que YA existe en la inmobiliaria, para detectar duplicados, contactos excluidos y
 * referencias (propietario de una propiedad, asesor de un lead). Todo con la transacción RLS de
 * quien importa: nunca se ve ni se toca nada de otra inmobiliaria.
 */

/** Propiedades por código y por título+dirección+ciudad (clave → id). Se carga una vez. */
export async function loadPropertyIndex(tx: Tx): Promise<Map<string, string>> {
  const rows = await tx
    .select({
      id: properties.id,
      code: properties.propertyCode,
      title: properties.title,
      address: properties.address,
      city: properties.city,
    })
    .from(properties)
  const index = new Map<string, string>()
  for (const r of rows) {
    if (r.code) index.set(`code:${r.code}`, r.id)
    const key = propertyTextKey(r.title, r.address ?? '', r.city)
    if (key && !index.has(key)) index.set(key, r.id)
  }
  return index
}

/** Propietarios por celular (E.164) → id. */
export async function ownersByPhone(tx: Tx, phones: string[]): Promise<Map<string, string>> {
  if (phones.length === 0) return new Map()
  const rows = await tx
    .select({ id: owners.id, phone: owners.phone })
    .from(owners)
    .where(inArray(owners.phone, [...new Set(phones)]))
  return new Map(rows.map((r) => [r.phone, r.id]))
}

/** Leads por celular (cualquier canal) y por correo (sin mayúsculas). */
export async function leadsByContact(
  tx: Tx,
  phones: string[],
  emails: string[],
): Promise<{ byPhone: Map<string, string>; byEmail: Map<string, string> }> {
  const byPhone = new Map<string, string>()
  const byEmail = new Map<string, string>()
  if (phones.length === 0 && emails.length === 0) return { byPhone, byEmail }
  const conds = []
  if (phones.length) conds.push(inArray(leads.phone, [...new Set(phones)]))
  if (emails.length) conds.push(inArray(sql`lower(${leads.email})`, [...new Set(emails)]))
  const rows = await tx
    .select({ id: leads.id, phone: leads.phone, email: leads.email })
    .from(leads)
    .where(or(...conds))
    .orderBy(leads.createdAt)
  for (const r of rows) {
    if (r.phone && !byPhone.has(r.phone)) byPhone.set(r.phone, r.id)
    const email = r.email?.toLowerCase()
    if (email && !byEmail.has(email)) byEmail.set(email, r.id)
  }
  return { byPhone, byEmail }
}

/**
 * Contactos EXCLUIDOS (a mano, por revocatoria o con los datos suprimidos): por el celular
 * en claro o por su huella (la supresión solo deja la huella). Celular → origen de la exclusión.
 */
export async function excludedPhones(
  tx: Tx,
  tenantId: string,
  keys: readonly Buffer[],
  phones: string[],
): Promise<Map<string, ExcludedContactSource>> {
  const out = new Map<string, ExcludedContactSource>()
  const unique = [...new Set(phones)]
  if (unique.length === 0) return out
  const byHash = new Map<string, string>()
  for (const phone of unique) {
    for (const h of contactHashes(keys, tenantId, { channel: 'whatsapp', id: phone })) {
      byHash.set(h, phone)
    }
  }
  const rows = await tx
    .select({
      phone: excludedContacts.phone,
      hash: excludedContacts.contactHash,
      source: excludedContacts.source,
    })
    .from(excludedContacts)
    .where(
      and(
        eq(excludedContacts.tenantId, tenantId),
        or(
          inArray(excludedContacts.phone, unique),
          inArray(excludedContacts.contactHash, [...byHash.keys()]),
        ),
      ),
    )
  const rank: Record<string, number> = { manual: 0, revocation: 1, suppression: 2 }
  for (const r of rows) {
    const phone = (r.hash && byHash.get(r.hash)) ?? r.phone
    if (!phone) continue
    const source = r.source as ExcludedContactSource
    const prev = out.get(phone)
    if (!prev || (rank[source] ?? 0) > (rank[prev] ?? 0)) out.set(phone, source)
  }
  return out
}

/** Asesores ACTIVOS (admin o agent) por correo → id (para asignar leads). */
export async function advisorsByEmail(tx: Tx, emails: string[]): Promise<Map<string, string>> {
  if (emails.length === 0) return new Map()
  const rows = await tx
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(
      and(
        inArray(sql`lower(${users.email})`, [...new Set(emails)]),
        eq(users.isActive, true),
        ne(users.role, 'read_only'),
      ),
    )
  return new Map(rows.map((r) => [r.email.toLowerCase(), r.id]))
}

/** Motivo de rechazo de un contacto excluido (sin revelar más de lo necesario). */
export const EXCLUSION_REASON: Record<ExcludedContactSource, string> = {
  manual: 'Contacto excluido: está en la lista de contactos excluidos de la inmobiliaria',
  revocation: 'Contacto excluido: el titular revocó la autorización de sus datos (Ley 1581)',
  suppression: 'Contacto excluido: los datos del titular fueron suprimidos (Ley 1581)',
  opt_out: 'Contacto excluido: pidió que no le escriban más',
}
