import type { ExternalSyncProvider } from '@inmobiliaria/contracts'
import type { AppDeps } from '../../context'
import { withKeyLock } from '../messaging/locks'
import { syncTarget } from './config'
import { type ExternalSyncJob, enqueueExternalSync } from './enqueue'
import { syncOwnerToNotion, syncPropertyToNotion } from './notion-sync'
import { syncPropertyToWasi } from './wasi-sync'

/*
 * Trabajo `external-sync` (pg-boss): relee el estado ACTUAL de la propiedad/propietario y lo
 * refleja en cada proveedor activo. Idempotente (huella del contenido) y sin efectos dentro de
 * transacciones del usuario. Sin integración configurada (o con la automática apagada en un
 * disparo automático) → no hace nada.
 */

type Deps = Pick<AppDeps, 'dbs' | 'data' | 'storage' | 'env' | 'integrations' | 'logger' | 'cipher'>

/** Esperas por fotos que se están procesando: 1, 2, 4… minutos, como mucho 6 veces. */
const PHOTO_WAIT = { max: 6, baseSeconds: 60 }

const ALL: ExternalSyncProvider[] = ['wasi', 'notion']

export async function runExternalSync(deps: Deps, job: ExternalSyncJob): Promise<void> {
  const providers = job.providers ?? ALL
  // Un trabajo automático y uno manual de la misma propiedad pueden coincidir: el lock evita
  // crear dos fichas en el proveedor (el segundo ve el enlace y actualiza).
  const lockKey = (p: ExternalSyncProvider) => `external-sync:${p}:${job.tenantId}:${job.entityId}`
  const wanted = async (p: ExternalSyncProvider) => {
    if (!providers.includes(p)) return null
    const t = await syncTarget(deps, job.tenantId, p)
    return t && (job.manual || t.autoSync) ? t : null
  }

  if (job.entity === 'owner') {
    const notion = await wanted('notion')
    if (notion?.provider === 'notion') {
      await syncOwnerToNotion(deps, notion, job.tenantId, job.entityId)
    }
    return
  }

  // Wasi primero: Notion enlaza la ficha de Wasi si ya existe.
  const wasi = await wanted('wasi')
  if (wasi?.provider === 'wasi') {
    const res = await withKeyLock(deps, lockKey('wasi'), () =>
      syncPropertyToWasi(deps, wasi, job.tenantId, job.entityId),
    )
    const waits = job.photoWait ?? 0
    if (res.photosPending && waits < PHOTO_WAIT.max) {
      await enqueueExternalSync(
        deps,
        { ...job, providers: ['wasi'], photoWait: waits + 1 },
        { delaySeconds: PHOTO_WAIT.baseSeconds * 2 ** waits },
      )
    }
  }
  const notion = await wanted('notion')
  if (notion?.provider === 'notion') {
    await withKeyLock(deps, lockKey('notion'), () =>
      syncPropertyToNotion(deps, notion, job.tenantId, job.entityId),
    )
  }
}
