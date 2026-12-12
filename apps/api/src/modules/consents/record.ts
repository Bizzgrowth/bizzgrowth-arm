import { createHash } from 'node:crypto'
import {
  CONSENT_TEXTS,
  type ConsentChannel,
  type ConsentPurpose,
  type ConsentSubjectType,
  LEGAL_DOCUMENTS,
} from '@inmobiliaria/contracts'
import type { Tx } from '../../db/client'
import { consentRecords } from '../../db/schema'

/*
 * Registro de la EVIDENCIA de una autorización (; Ley 1581 art. 9, Decreto 1377 de 2013
 * art. 7–8): versión y SHA-256 del texto exacto (CONSENT_TEXTS de contracts), documento al que
 * remite y su versión vigente, fecha (de la base), IP, navegador, canal y referencia del titular.
 * Va SIEMPRE en la misma transacción que crea o actualiza al titular (si falla, no queda un
 * lead sin su autorización). Tabla de solo inserción (migración 0191).
 */

export interface ConsentInput {
  /** `null` = autorización ante la plataforma (sin inmobiliaria). */
  tenantId: string | null
  subjectType: ConsentSubjectType
  subjectId: string | null
  purpose: ConsentPurpose
  channel: ConsentChannel
  propertyId?: string | null
  ip?: string | null
  userAgent?: string | null
  /** usuario que declaró/registró (panel o creador de la API key) y la API key usada. */
  declaredBy?: string | null
  apiKeyId?: string | null
}

/** SHA-256 (hex) del texto de una autorización (plantilla, sin rellenar). */
export function consentTextSha256(purpose: ConsentPurpose): string {
  return createHash('sha256').update(CONSENT_TEXTS[purpose].text, 'utf8').digest('hex')
}

export async function recordConsent(tx: Tx, c: ConsentInput): Promise<string | null> {
  const text = CONSENT_TEXTS[c.purpose]
  const doc = LEGAL_DOCUMENTS[text.document]
  const [row] = await tx
    .insert(consentRecords)
    .values({
      tenantId: c.tenantId,
      subjectType: c.subjectType,
      subjectId: c.subjectId,
      purpose: c.purpose,
      channel: c.channel,
      consentVersion: text.version,
      textSha256: consentTextSha256(c.purpose),
      document: text.document,
      documentVersion: doc.version,
      propertyId: c.propertyId ?? null,
      ip: c.ip ?? null,
      userAgent: c.userAgent?.slice(0, 300) ?? null,
      declaredBy: c.declaredBy ?? null,
      apiKeyId: c.apiKeyId ?? null,
    })
    .returning({ id: consentRecords.id })
  return row?.id ?? null
}
