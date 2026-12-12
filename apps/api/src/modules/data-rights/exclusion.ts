import type { ExcludedContactSource } from '@inmobiliaria/contracts'
import { and, eq, inArray, or, type SQL } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { excludedContacts } from '../../db/schema'
import { type ContactIdentity, contactHash, contactHashes } from './contact-hash'

/*
 * Contactos excluidos por los derechos del titular. Una identidad (teléfono o cuenta de
 * Instagram/Messenger) queda en `excluded_contacts` con su huella:
 *  - `revocation`: revocó la autorización → el asistente no le responde ni procesa sus mensajes
 *    con IA, pero se GUARDAN para que el equipo tramite la solicitud;
 *  - `suppression`: datos suprimidos → solo la huella (sin teléfono ni nombre); sus mensajes se
 *    descartan.
 * Nunca se baja de nivel: suppression > revocation > manual.
 */

// `opt_out` (sin proactivos) es el nivel más bajo: cualquier otra exclusión lo reemplaza.
const RANK: Record<ExcludedContactSource, number> = {
  opt_out: -1,
  manual: 0,
  revocation: 1,
  suppression: 2,
}

export interface ExclusionInput {
  tenantId: string
  identity: ContactIdentity
  keys: readonly Buffer[]
  source: Exclude<ExcludedContactSource, 'manual'>
  name: string | null
  reason: string
  createdBy: string | null
}

/** Condición "esta identidad está en la lista" (huella con cualquier clave o teléfono en claro). */
export function exclusionMatch(
  tenantId: string,
  identity: ContactIdentity,
  keys: readonly Buffer[],
): SQL {
  const hashes = contactHashes(keys, tenantId, identity)
  const byIdentity =
    identity.channel === 'whatsapp'
      ? or(inArray(excludedContacts.contactHash, hashes), eq(excludedContacts.phone, identity.id))
      : inArray(excludedContacts.contactHash, hashes)
  return and(eq(excludedContacts.tenantId, tenantId), byIdentity) as SQL
}

/**
 * ¿Alguna de estas identidades revocó la autorización o tiene los datos suprimidos? (las
 * exclusiones manuales no cuentan: siguen recibiendo los avisos de sus citas, como antes).
 */
export async function hasRevokedConsent(
  tx: Tx,
  tenantId: string,
  identities: readonly ContactIdentity[],
  keys: readonly Buffer[],
): Promise<boolean> {
  if (identities.length === 0) return false
  const [row] = await tx
    .select({ id: excludedContacts.id })
    .from(excludedContacts)
    .where(
      and(
        or(...identities.map((i) => exclusionMatch(tenantId, i, keys))),
        inArray(excludedContacts.source, ['revocation', 'suppression']),
      ),
    )
    .limit(1)
  return Boolean(row)
}

/** Crea o eleva la exclusión de una identidad. Devuelve el id de la fila. */
export async function upsertExclusion(tx: Tx, e: ExclusionInput): Promise<string> {
  const keep = e.source === 'suppression' ? null : e.name
  const phone =
    e.source === 'suppression' || e.identity.channel !== 'whatsapp' ? null : e.identity.id
  const hash = contactHash(e.keys[0] as Buffer, e.tenantId, e.identity)
  const found = await tx
    .select()
    .from(excludedContacts)
    .where(exclusionMatch(e.tenantId, e.identity, e.keys))
  if (found.length === 0) {
    const [row] = await tx
      .insert(excludedContacts)
      .values({
        tenantId: e.tenantId,
        phone,
        name: keep,
        reason: e.reason,
        source: e.source,
        contactHash: hash,
        createdBy: e.createdBy,
      })
      .returning({ id: excludedContacts.id })
    if (!row) throw new Error('No se pudo excluir el contacto')
    return row.id
  }
  // Puede haber dos filas (una a mano por teléfono y otra con huella): se conserva la primera.
  const [first, ...rest] = found
  if (!first) throw new Error('Exclusión no encontrada')
  if (rest.length > 0) {
    await tx.delete(excludedContacts).where(
      inArray(
        excludedContacts.id,
        rest.map((r) => r.id),
      ),
    )
  }
  const current = (first.source as ExcludedContactSource) ?? 'manual'
  const source = RANK[e.source] >= RANK[current] ? e.source : current
  await tx
    .update(excludedContacts)
    .set({
      source,
      contactHash: hash,
      reason: e.reason,
      ...(source === 'suppression' ? { phone: null, name: null } : {}),
    })
    .where(eq(excludedContacts.id, first.id))
  return first.id
}
