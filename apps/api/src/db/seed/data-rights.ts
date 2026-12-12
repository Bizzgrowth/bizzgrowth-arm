import { bogotaDate, dataRequestDueOn } from '@inmobiliaria/contracts'
import { dataSubjectRequests } from '../schema'
import { at, type SeedCtx } from './context'

/**
 * una consulta de titular en trámite por tenant ("quiere conocer sus datos", recibida por
 * correo hace 3 días). Mínimo para que la tabla tenga filas de los dos tenants (pruebas de RLS)
 * y para ver la leyenda "Consulta en trámite" en el panel.
 */
export async function seedDataRequests(ctx: SeedCtx, refs: { adminId: string; leadIds: string[] }) {
  const { tx, id, tenantId, base } = ctx
  const leadId = refs.leadIds[3]
  if (!leadId) return
  const receivedOn = bogotaDate(at(base, -3))
  await tx
    .insert(dataSubjectRequests)
    .values({
      id: id('data-request:access'),
      tenantId,
      leadId,
      subjectRef: leadId,
      kind: 'query',
      topic: 'access',
      channel: 'email',
      origin: 'panel',
      receivedOn,
      dueOn: dataRequestDueOn('query', receivedOn),
      notes: 'Pidió por correo saber qué datos suyos tiene la inmobiliaria.',
      createdBy: refs.adminId,
    })
    .onConflictDoNothing()
}
