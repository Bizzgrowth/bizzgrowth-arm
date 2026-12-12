import {
  EXTERNAL_SYNC_ENTITIES,
  EXTERNAL_SYNC_PROVIDERS,
  type ExternalSyncEntity,
  type ExternalSyncProvider,
} from '@inmobiliaria/contracts'
import { z } from 'zod'
import type { AppDeps } from '../../context'
import { JOB_NAMES } from '../../integrations/runtime'

/** Trabajo `external-sync`: una propiedad o un propietario hacia Wasi y/o Notion. */
export interface ExternalSyncJob {
  tenantId: string
  entity: ExternalSyncEntity
  entityId: string
  /** Solo estos proveedores ("Sincronizar ahora" / "Publicar todo" de uno). Sin definir = todos. */
  providers?: ExternalSyncProvider[]
  /** Pedido por un administrador: no exige la sincronización automática. */
  manual?: boolean
  /** Reintentos por fotos que aún se están procesando (ver `PHOTO_WAIT`). */
  photoWait?: number
}

const jobSchema = z.object({
  tenantId: z.uuid(),
  entity: z.enum(EXTERNAL_SYNC_ENTITIES),
  entityId: z.uuid(),
  providers: z.array(z.enum(EXTERNAL_SYNC_PROVIDERS)).min(1).optional(),
  manual: z.boolean().optional(),
  photoWait: z.number().int().min(0).max(20).optional(),
})

/** Datos del trabajo (vienen de la cola: se validan). Inválidos → se descarta. */
export function parseExternalSyncJob(data: Record<string, unknown>): ExternalSyncJob | null {
  const r = jobSchema.safeParse(data)
  return r.success ? r.data : null
}

/** Espera antes de ejecutar: agrupa ediciones seguidas de la misma propiedad (debounce). */
export const DEBOUNCE_SECONDS = 5

/**
 * Encola la sincronización. Política `stately` + clave por entidad y alcance: mientras haya uno
 * en espera, los siguientes se descartan (el que corre relee el estado actual).
 */
export async function enqueueExternalSync(
  deps: Pick<AppDeps, 'integrations'>,
  job: ExternalSyncJob,
  opts: { delaySeconds?: number } = {},
): Promise<void> {
  const scope = `${job.providers?.join(',') ?? 'all'}${job.manual ? ':manual' : ''}`
  await deps.integrations.queue.send(
    JOB_NAMES.externalSync,
    { ...job },
    {
      singletonKey: `${job.tenantId}:${job.entity}:${job.entityId}:${scope}`,
      startAfterSeconds: opts.delaySeconds ?? DEBOUNCE_SECONDS,
    },
  )
}
