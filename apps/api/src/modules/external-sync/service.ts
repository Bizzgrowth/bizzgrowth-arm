import {
  EXTERNAL_SYNC_PROVIDERS,
  type ExternalSyncProvider,
  type ExternalSyncQueued,
  type ExternalSyncSummary,
  type PropertySyncStatus,
} from '@inmobiliaria/contracts'
import { and, count, eq, max, sql } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import { externalSyncRefs, properties } from '../../db/schema'
import { audit } from '../../lib/audit'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { syncTarget } from './config'
import { enqueueExternalSync } from './enqueue'
import { markPending } from './refs'

/*
 * Lo que usa el panel (solo administradores, `integrations:manage`): estado por propiedad,
 * resumen por proveedor, "Sincronizar ahora" y "Publicar todo". Las lecturas van con RLS
 * (scope.db); encolar no llama a ningún proveedor.
 */

type Deps = Pick<AppDeps, 'env' | 'cipher' | 'integrations' | 'data'>

const NOT_CONFIGURED = 'La integración no está configurada con credenciales propias'

/** Las propiedades de "Publicar todo" se escalonan para no saturar al proveedor. */
const PUBLISH_ALL_STEP_SECONDS = 2

async function targets(deps: Deps, tenantId: string) {
  const out = new Map<ExternalSyncProvider, { autoSync: boolean } | null>()
  for (const p of EXTERNAL_SYNC_PROVIDERS) {
    const t = await syncTarget(deps, tenantId, p)
    out.set(p, t ? { autoSync: t.autoSync } : null)
  }
  return out
}

async function assertProperty(scope: Scope, id: string) {
  const rows = await scope.db.read((tx) =>
    tx.select({ id: properties.id }).from(properties).where(eq(properties.id, id)).limit(1),
  )
  // Recurso ajeno o inexistente: el MISMO 404.
  if (rows.length === 0) throw errors.notFound('Propiedad')
}

export async function propertySyncStatus(
  deps: Deps,
  scope: Scope,
  propertyId: string,
): Promise<PropertySyncStatus> {
  await assertProperty(scope, propertyId)
  const [conf, refs] = await Promise.all([
    targets(deps, scope.auth.tenant.id),
    scope.db.read((tx) =>
      tx
        .select()
        .from(externalSyncRefs)
        .where(
          and(eq(externalSyncRefs.entity, 'property'), eq(externalSyncRefs.entityId, propertyId)),
        ),
    ),
  ])
  return {
    propertyId,
    items: EXTERNAL_SYNC_PROVIDERS.map((provider) => {
      const ref = refs.find((r) => r.provider === provider)
      const t = conf.get(provider)
      return {
        provider,
        configured: Boolean(t),
        autoSync: t?.autoSync ?? false,
        status: (ref?.status as PropertySyncStatus['items'][number]['status']) ?? null,
        externalUrl: ref?.externalUrl ?? null,
        lastError: ref?.lastError ?? null,
        syncedAt: ref?.syncedAt?.toISOString() ?? null,
        updatedAt: ref?.updatedAt.toISOString() ?? null,
      }
    }),
  }
}

/** "Sincronizar ahora" de una propiedad (todos los proveedores configurados). */
export async function syncPropertyNow(
  deps: Deps,
  scope: Scope,
  propertyId: string,
): Promise<ExternalSyncQueued> {
  await assertProperty(scope, propertyId)
  const tenantId = scope.auth.tenant.id
  const conf = await targets(deps, tenantId)
  const providers = EXTERNAL_SYNC_PROVIDERS.filter((p) => conf.get(p))
  if (providers.length === 0) throw errors.invalidState(NOT_CONFIGURED)
  for (const provider of providers) {
    await markPending(deps, { tenantId, entity: 'property', entityId: propertyId, provider })
  }
  await enqueueExternalSync(
    deps,
    { tenantId, entity: 'property', entityId: propertyId, providers, manual: true },
    { delaySeconds: 0 },
  )
  return { queued: 1 }
}

export async function syncSummary(
  deps: Deps,
  scope: Scope,
  provider: ExternalSyncProvider,
): Promise<ExternalSyncSummary> {
  const t = await syncTarget(deps, scope.auth.tenant.id, provider)
  const rows = await scope.db.read((tx) =>
    tx
      .select({
        status: externalSyncRefs.status,
        n: count(),
        last: max(externalSyncRefs.syncedAt),
      })
      .from(externalSyncRefs)
      .where(and(eq(externalSyncRefs.provider, provider), eq(externalSyncRefs.entity, 'property')))
      .groupBy(externalSyncRefs.status),
  )
  const counts = { pending: 0, synced: 0, error: 0, removed: 0 }
  let last: Date | null = null
  for (const r of rows) {
    if (r.status in counts) counts[r.status as keyof typeof counts] = r.n
    if (r.last && (!last || r.last > last)) last = r.last
  }
  return {
    provider,
    configured: Boolean(t),
    autoSync: t?.autoSync ?? false,
    counts,
    lastSyncedAt: last?.toISOString() ?? null,
  }
}

/**
 * "Publicar todo": encola cada propiedad de la inmobiliaria para ESE proveedor. Wasi decide
 * propiedad por propiedad qué es publicable (lo demás se retira o se omite); Notion las
 * registra todas.
 */
export async function publishAll(
  deps: Deps,
  scope: Scope,
  provider: ExternalSyncProvider,
): Promise<ExternalSyncQueued> {
  const tenantId = scope.auth.tenant.id
  if (!(await syncTarget(deps, tenantId, provider))) throw errors.invalidState(NOT_CONFIGURED)
  const rows = await scope.db.run(async (tx) => {
    const list = await tx
      .select({ id: properties.id })
      .from(properties)
      .orderBy(sql`${properties.createdAt} asc`)
    await audit(tx, scope, {
      action: 'integration.publish_all',
      entity: 'integration',
      entityId: provider,
      diff: { properties: list.length },
    })
    return list
  })
  let i = 0
  for (const r of rows) {
    await enqueueExternalSync(
      deps,
      { tenantId, entity: 'property', entityId: r.id, providers: [provider], manual: true },
      { delaySeconds: Math.floor(i++ / 5) * PUBLISH_ALL_STEP_SECONDS },
    )
  }
  return { queued: rows.length }
}
