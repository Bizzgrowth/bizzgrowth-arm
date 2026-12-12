import { sql } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import { JOB_NAMES } from '../../integrations/runtime'
import type { DomainEventMap } from '../../lib/domain-events'
import { enqueueExternalSync } from '../external-sync/enqueue'
import { aiReviewAvailable } from '../moderation/service'

/*
 * Efectos de una importación, desde el OUTBOX (nunca dentro de la transacción del lote):
 *  - `import.requested` → encola el trabajo `data-import` (uno por importación).
 *  - `import.batch_committed` (UN evento por lote de hasta 500 filas, no uno por fila) →
 *    sincronización con Wasi/Notion (si la inmobiliaria la tiene automática) y revisión del
 *    texto con IA (si está disponible), ESCALONADAS como "Publicar todo": 5 cada 2 s, contando
 *    desde la posición de la fila en el archivo para que los lotes no se amontonen. Usan las
 *    mismas claves `singletonKey` que el alta manual (`tenant:entidad:id:all` y el id de la
 *    propiedad): si alguien edita la propiedad mientras tanto, no se duplica el trabajo.
 * Los leads importados no disparan nada (ni webhooks `lead.created` ni avisos).
 */

type Deps = Pick<AppDeps, 'data' | 'env' | 'integrations' | 'logger'>

const STEP_SECONDS = 2
const PER_STEP = 5
/** Debounce de la sincronización externa (igual que al guardar a mano). */
const SYNC_DELAY_SECONDS = 5
const AI_DELAY_SECONDS = 3

export async function requestImportJob(
  deps: Deps,
  tenantId: string,
  p: DomainEventMap['import.requested'],
): Promise<void> {
  await deps.integrations.queue.send(
    JOB_NAMES.dataImport,
    { tenantId, importId: p.importId },
    { singletonKey: p.importId },
  )
}

async function syncWanted(deps: Deps, tenantId: string): Promise<boolean> {
  const rows = await deps.data.withSystem(
    (tx) =>
      tx.execute<{ wanted: boolean }>(
        sql`select public.external_sync_wanted(${tenantId}::uuid) as wanted`,
      ),
    { readOnly: true },
  )
  return Boolean(rows[0]?.wanted)
}

export async function importBatchFollowups(
  deps: Deps,
  tenantId: string,
  p: DomainEventMap['import.batch_committed'],
): Promise<void> {
  const delay = (i: number) => Math.floor((p.offset + i) / PER_STEP) * STEP_SECONDS
  if (await syncWanted(deps, tenantId)) {
    // Propietarios: como en el alta manual, solo los actualizados (crear uno no sincroniza).
    const ids = p.entity === 'owners' ? p.updated : [...p.created, ...p.updated]
    const entity = p.entity === 'owners' ? 'owner' : 'property'
    for (const [i, entityId] of ids.entries()) {
      await enqueueExternalSync(
        deps,
        { tenantId, entity, entityId },
        { delaySeconds: SYNC_DELAY_SECONDS + delay(i) },
      )
    }
  }
  if (p.entity === 'properties' && aiReviewAvailable(deps)) {
    for (const [i, propertyId] of [...p.created, ...p.updated].entries()) {
      await deps.integrations.queue.send(
        JOB_NAMES.moderationText,
        { tenantId, propertyId },
        { singletonKey: propertyId, startAfterSeconds: AI_DELAY_SECONDS + delay(i) },
      )
    }
  }
}
