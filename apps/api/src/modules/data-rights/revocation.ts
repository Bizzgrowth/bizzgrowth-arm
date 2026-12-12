import type { ConsentChannel } from '@inmobiliaria/contracts'
import type { Tx } from '../../db/client'
import { recordConsent } from '../consents/record'

/*
 * Evidencia de una REVOCATORIA de la autorización (; Ley 1581 art. 8 lit. e, Decreto 1377
 * art. 9): una fila `revocation` en `consent_records` (solo inserción) con el texto de la
 * confirmación que recibe el titular, el canal por el que la pidió y, si la registró una persona
 * del panel, quién. Va en la misma transacción que la exclusión del contacto.
 */
export async function recordRevocation(
  tx: Tx,
  r: { tenantId: string; leadId: string; channel: ConsentChannel; declaredBy?: string | null },
): Promise<string | null> {
  return recordConsent(tx, {
    tenantId: r.tenantId,
    subjectType: 'lead',
    subjectId: r.leadId,
    purpose: 'revocation',
    channel: r.channel,
    declaredBy: r.declaredBy ?? null,
  })
}
