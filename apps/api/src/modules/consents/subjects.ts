import { type SQL, sql } from 'drizzle-orm'
import { consentRecords } from '../../db/schema'

/*
 * autorizaciones de un LEAD, incluidas las de los clientes que se le fusionaron. La
 * evidencia es de solo inserción (migraciones 0191/0201): al unir leads NO se reescribe
 * `subject_id` (sigue siendo el titular tal como la otorgó por ese canal, con su versión, huella
 * y fecha); el principal la ve por el alias de `lead_merges` (las fusiones encadenadas ya
 * apuntan al principal final). Con RLS: `lead_merges` solo muestra los alias del tenant.
 */
export function leadConsentsWhere(leadId: string): SQL {
  return sql`(${consentRecords.subjectType} = 'lead' and (${consentRecords.subjectId} = ${leadId}::uuid
    or ${consentRecords.subjectId} in (select m.merged_lead_id from public.lead_merges m
      where m.primary_lead_id = ${leadId}::uuid)))`
}
