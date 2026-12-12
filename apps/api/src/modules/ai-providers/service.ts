import {
  AI_PROVIDER_LABELS,
  AI_PROVIDERS,
  type AiBalance,
  type AiFxRate,
  type AiFxRateInput,
  type AiModelList,
  type AiModelPrice,
  type AiModelPriceInput,
  type AiProvider,
  type AiProviderKeyResult,
  type AiProviderStatus,
  type AiProviderUpdateInput,
  type AiRouting,
  type AiRoutingInput,
} from '@inmobiliaria/contracts'
import type { AppDeps } from '../../context'
import type { Tx } from '../../db/client'
import { AppError, errors } from '../../lib/errors'
import { auditPlatform, type PlatformScope } from '../platform/service/common'
import {
  BALANCE_UNSUPPORTED,
  DEFAULT_BASE_URLS,
  deepseekBalance,
  type LiveModel,
  listLiveModels,
  ProviderCallError,
} from './catalog'
import { invalidateLlmChain } from './chain'
import * as repo from './repo'
import { probeModel, verifyModels } from './verify'

/*
 * Consola de IA de la plataforma: estado de los proveedores,
 * claves (validadas EN VIVO antes de guardarlas, cifradas, nunca devueltas), modelos y saldo en
 * vivo, cadena de respaldo y precios. Todo como sistema (`app_admin`) y auditado como acción de
 * plataforma (`actor_type = 'platform'`, sin tenant). El gasto está en `spend.ts`.
 */

export type Deps = Pick<AppDeps, 'data' | 'cipher' | 'logger' | 'integrations'>

const MODELS_TTL_MS = 5 * 60_000
const modelCaches = new WeakMap<object, Map<AiProvider, { at: number; models: LiveModel[] }>>()

function modelCache(deps: Pick<AppDeps, 'data'>) {
  let cache = modelCaches.get(deps.data)
  if (!cache) {
    cache = new Map()
    modelCaches.set(deps.data, cache)
  }
  return cache
}

const iso = (d: Date | null) => (d ? d.toISOString() : null)
const sys = <T>(deps: Deps, fn: (tx: Tx) => Promise<T>) => deps.data.withSystem(fn)
const read = <T>(deps: Deps, fn: (tx: Tx) => Promise<T>) =>
  deps.data.withSystem(fn, { readOnly: true })

/** Fallo del proveedor → error de la API (sin la respuesta del proveedor ni la clave). */
function toAppError(err: unknown): unknown {
  if (!(err instanceof ProviderCallError)) return err
  if (err.kind === 'auth' || err.kind === 'no_balance') return errors.badRequest(err.message)
  return new AppError(502, 'UPSTREAM_ERROR', err.message)
}

function toStatus(row: repo.ProviderRow, inChain: Set<string>): AiProviderStatus {
  const provider = row.provider as AiProvider
  return {
    provider,
    label: AI_PROVIDER_LABELS[provider],
    hasKey: row.apiKeyEncrypted !== null,
    keyLast4: row.keyLast4,
    enabled: row.enabled,
    baseUrl: DEFAULT_BASE_URLS[provider],
    verifiedAt: iso(row.verifiedAt),
    lastError: row.lastError,
    balanceSupported: provider === 'deepseek',
    inChain: inChain.has(provider),
    updatedAt: iso(row.updatedAt),
  }
}

async function statusOf(tx: Tx, provider: AiProvider): Promise<AiProviderStatus> {
  const row = await repo.ensureProvider(tx, provider)
  const chain = await repo.getChain(tx)
  return toStatus(row, new Set(chain.map((l) => l.provider)))
}

export async function listProviderStatus(deps: Deps): Promise<AiProviderStatus[]> {
  return read(deps, async (tx) => {
    const [rows, chain] = await Promise.all([repo.listProviders(tx), repo.getChain(tx)])
    const inChain = new Set(chain.map((l) => l.provider))
    const byProvider = new Map(rows.map((r) => [r.provider, r]))
    return AI_PROVIDERS.flatMap((p) => {
      const row = byProvider.get(p)
      return row ? [toStatus(row, inChain)] : []
    })
  })
}

function withPrices(
  provider: AiProvider,
  models: LiveModel[],
  prices: repo.PriceRow[],
  fetchedAt: number,
  cached: boolean,
): AiModelList {
  const byModel = new Map(prices.filter((p) => p.provider === provider).map((p) => [p.model, p]))
  return {
    provider,
    fetchedAt: new Date(fetchedAt).toISOString(),
    cached,
    models: models.map((m) => {
      const p = byModel.get(m.id)
      return {
        id: m.id,
        label: m.label,
        ...(m.available === undefined ? {} : { available: m.available }),
        ...(m.reason ? { reason: m.reason } : {}),
        price: p
          ? {
              inputPerMTok: p.inputPerMTok,
              cachedInputPerMTok: p.cachedInputPerMTok,
              outputPerMTok: p.outputPerMTok,
            }
          : null,
      }
    }),
  }
}

async function providerWithKey(deps: Deps, provider: AiProvider) {
  const row = await read(deps, (tx) => repo.ensureProvider(tx, provider))
  const apiKey = repo.decryptApiKey(deps.cipher, row)
  if (!apiKey) throw errors.conflict(`Conecta primero la clave de ${AI_PROVIDER_LABELS[provider]}`)
  return { row, apiKey }
}

/** Modelos en vivo con caché de unos minutos (`refresh` la salta). */
async function liveModels(deps: Deps, provider: AiProvider, refresh: boolean) {
  const cache = modelCache(deps)
  const hit = cache.get(provider)
  if (!refresh && hit && Date.now() - hit.at < MODELS_TTL_MS) {
    return { models: hit.models, at: hit.at, cached: true }
  }
  const { row, apiKey } = await providerWithKey(deps, provider)
  try {
    const listed = await listLiveModels(deps.integrations.fetch, provider, apiKey)
    const models = await verifyModels(deps.integrations.fetch, provider, apiKey, listed)
    const at = Date.now()
    cache.set(provider, { at, models })
    if (row.lastError)
      await sys(deps, (tx) => repo.updateProvider(tx, provider, { lastError: null }))
    return { models, at, cached: false }
  } catch (err) {
    if (err instanceof ProviderCallError) {
      await sys(deps, (tx) => repo.updateProvider(tx, provider, { lastError: err.message }))
    }
    throw toAppError(err)
  }
}

export async function providerModels(
  deps: Deps,
  provider: AiProvider,
  refresh: boolean,
): Promise<AiModelList> {
  const live = await liveModels(deps, provider, refresh)
  const prices = await read(deps, repo.listPrices)
  return withPrices(provider, live.models, prices, live.at, live.cached)
}

export async function setProviderKey(
  deps: Deps,
  scope: PlatformScope,
  provider: AiProvider,
  apiKey: string,
): Promise<AiProviderKeyResult> {
  const current = await read(deps, (tx) => repo.ensureProvider(tx, provider))
  let models: LiveModel[]
  try {
    // Validación en vivo ANTES de guardar: una clave que el proveedor rechaza no se guarda.
    models = await listLiveModels(deps.integrations.fetch, provider, apiKey)
  } catch (err) {
    throw toAppError(err)
  }
  models = await verifyModels(deps.integrations.fetch, provider, apiKey, models)
  const at = Date.now()
  const status = await sys(deps, async (tx) => {
    await repo.updateProvider(tx, provider, {
      apiKeyEncrypted: repo.encryptApiKey(deps.cipher, provider, apiKey),
      keyLast4: apiKey.slice(-4),
      verifiedAt: new Date(at),
      lastError: null,
      updatedBy: scope.actor.userId,
    })
    await auditPlatform(tx, scope, {
      tenantId: null,
      action: current.apiKeyEncrypted ? 'ai_provider.key_replaced' : 'ai_provider.key_set',
      entity: 'ai_provider',
      entityId: provider,
      diff: { last4: apiKey.slice(-4), models: models.length },
    })
    return statusOf(tx, provider)
  })
  modelCache(deps).set(provider, { at, models })
  invalidateLlmChain(deps)
  const prices = await read(deps, repo.listPrices)
  return { provider: status, models: withPrices(provider, models, prices, at, false) }
}

export async function removeProviderKey(
  deps: Deps,
  scope: PlatformScope,
  provider: AiProvider,
): Promise<AiProviderStatus> {
  const status = await sys(deps, async (tx) => {
    await repo.updateProvider(tx, provider, {
      apiKeyEncrypted: null,
      keyLast4: null,
      verifiedAt: null,
      lastError: null,
      updatedBy: scope.actor.userId,
    })
    const removed = await repo.dropProviderFromChain(tx, provider, scope.actor.userId)
    await auditPlatform(tx, scope, {
      tenantId: null,
      action: 'ai_provider.key_removed',
      entity: 'ai_provider',
      entityId: provider,
      diff: { removedFromChain: removed },
    })
    return statusOf(tx, provider)
  })
  modelCache(deps).delete(provider)
  invalidateLlmChain(deps)
  return status
}

export async function updateProviderSettings(
  deps: Deps,
  scope: PlatformScope,
  provider: AiProvider,
  patch: AiProviderUpdateInput,
): Promise<AiProviderStatus> {
  const status = await sys(deps, async (tx) => {
    await repo.updateProvider(tx, provider, {
      enabled: patch.enabled,
      updatedBy: scope.actor.userId,
    })
    await auditPlatform(tx, scope, {
      tenantId: null,
      action: 'ai_provider.updated',
      entity: 'ai_provider',
      entityId: provider,
      diff: { enabled: patch.enabled },
    })
    return statusOf(tx, provider)
  })
  invalidateLlmChain(deps)
  return status
}

export async function providerBalance(deps: Deps, provider: AiProvider): Promise<AiBalance> {
  const checkedAt = new Date().toISOString()
  if (provider !== 'deepseek') {
    return { supported: false, ...BALANCE_UNSUPPORTED[provider], checkedAt }
  }
  const { apiKey } = await providerWithKey(deps, provider)
  try {
    const live = await deepseekBalance(deps.integrations.fetch, apiKey)
    return { supported: true, ...live, checkedAt }
  } catch (err) {
    throw toAppError(err)
  }
}

function routingOf(chain: repo.RoutingRow[], providers: repo.ProviderRow[]): AiRouting {
  const byProvider = new Map(providers.map((p) => [p.provider, p]))
  const warnings: string[] = []
  for (const l of chain) {
    const p = byProvider.get(l.provider)
    const name = AI_PROVIDER_LABELS[l.provider as AiProvider] ?? l.provider
    if (!p?.apiKeyEncrypted) warnings.push(`${name} no tiene clave: ${l.model} se salta`)
    else if (!p.enabled) warnings.push(`${name} está apagado: ${l.model} se salta`)
  }
  const updatedAt = chain.reduce<Date | null>(
    (max, l) => (!max || l.updatedAt > max ? l.updatedAt : max),
    null,
  )
  return {
    chain: chain.map((l) => ({ provider: l.provider as AiProvider, model: l.model })),
    source: chain.length ? 'database' : 'environment',
    updatedAt: iso(updatedAt),
    warnings,
  }
}

export async function getRouting(deps: Deps): Promise<AiRouting> {
  return read(deps, async (tx) => routingOf(await repo.getChain(tx), await repo.listProviders(tx)))
}

export async function setRouting(
  deps: Deps,
  scope: PlatformScope,
  input: AiRoutingInput,
): Promise<AiRouting> {
  const providers = await read(deps, repo.listProviders)
  const byProvider = new Map(providers.map((p) => [p.provider, p]))
  const issues: { path: (string | number)[]; message: string; code: string }[] = []
  for (const [i, link] of input.chain.entries()) {
    const name = AI_PROVIDER_LABELS[link.provider]
    const row = byProvider.get(link.provider)
    if (!row?.apiKeyEncrypted) {
      issues.push({
        path: ['chain', i, 'provider'],
        message: `${name} no tiene clave`,
        code: 'custom',
      })
      continue
    }
    if (!row.enabled) {
      issues.push({
        path: ['chain', i, 'provider'],
        message: `${name} está apagado`,
        code: 'custom',
      })
      continue
    }
    const { models } = await liveModels(deps, link.provider, false)
    if (!models.some((m) => m.id === link.model)) {
      issues.push({
        path: ['chain', i, 'model'],
        message: `${name} no ofrece el modelo ${link.model} con esta clave`,
        code: 'custom',
      })
      continue
    }
    // Verificación real y fresca del modelo elegido (la lista en caché puede estar vieja).
    const apiKey = repo.decryptApiKey(deps.cipher, row)
    const check = apiKey
      ? await probeModel(deps.integrations.fetch, link.provider, link.model, apiKey)
      : { available: undefined, reason: undefined }
    if (check.available === false) {
      issues.push({
        path: ['chain', i, 'model'],
        message: `${link.model} no está disponible: ${check.reason ?? 'el proveedor no responde con este modelo'}`,
        code: 'custom',
      })
    }
  }
  if (issues.length)
    throw errors.validation('La cadena tiene eslabones que no se pueden usar', issues)
  const routing = await sys(deps, async (tx) => {
    await repo.replaceChain(tx, input.chain, scope.actor.userId)
    await auditPlatform(tx, scope, {
      tenantId: null,
      action: 'ai_routing.updated',
      entity: 'ai_routing',
      entityId: 'chain',
      diff: { chain: input.chain.map((l) => `${l.provider}/${l.model}`) },
    })
    return routingOf(await repo.getChain(tx), await repo.listProviders(tx))
  })
  invalidateLlmChain(deps)
  return routing
}

function toPrice(r: repo.PriceRow): AiModelPrice {
  return {
    provider: r.provider as AiProvider,
    model: r.model,
    inputPerMTok: r.inputPerMTok,
    cachedInputPerMTok: r.cachedInputPerMTok,
    outputPerMTok: r.outputPerMTok,
    sourceUrl: r.sourceUrl,
    verifiedAt: r.verifiedAt,
    note: r.note,
    updatedAt: r.updatedAt.toISOString(),
  }
}

export async function listPrices(deps: Deps): Promise<AiModelPrice[]> {
  return (await read(deps, repo.listPrices)).map(toPrice)
}

export async function setPrice(
  deps: Deps,
  scope: PlatformScope,
  input: AiModelPriceInput,
): Promise<AiModelPrice> {
  const today = deps.integrations.clock.now().toISOString().slice(0, 10)
  return sys(deps, async (tx) => {
    const row = await repo.upsertPrice(tx, input, scope.actor.userId, today)
    await auditPlatform(tx, scope, {
      tenantId: null,
      action: 'ai_price.updated',
      entity: 'ai_model_price',
      entityId: `${input.provider}/${input.model}`,
      diff: {
        input: input.inputPerMTok,
        cached: input.cachedInputPerMTok,
        output: input.outputPerMTok,
      },
    })
    return toPrice(row)
  })
}

const toFx = (r: NonNullable<Awaited<ReturnType<typeof repo.getFxRate>>>): AiFxRate => ({
  usdCop: r.usdCop,
  rateDate: r.rateDate,
  updatedAt: iso(r.updatedAt),
})

/** Tasa USD→COP vigente (null = sin tasa: la consola muestra solo USD). */
export async function getFxRate(deps: Deps): Promise<AiFxRate | null> {
  return read(deps, async (tx) => {
    const row = await repo.getFxRate(tx)
    return row ? toFx(row) : null
  })
}

export async function setFxRate(
  deps: Deps,
  scope: PlatformScope,
  input: AiFxRateInput,
): Promise<AiFxRate> {
  return sys(deps, async (tx) => {
    const row = await repo.upsertFxRate(tx, input, scope.actor.userId)
    await auditPlatform(tx, scope, {
      tenantId: null,
      action: 'ai_fx_rate.updated',
      entity: 'ai_fx_rate',
      entityId: '1',
      diff: { usdCop: input.usdCop, rateDate: input.rateDate },
    })
    return toFx(row)
  })
}
