import type { AiProvider, AiProviderCheck } from '@inmobiliaria/contracts'
import { listLiveModels, ProviderCallError } from './catalog'
import * as repo from './repo'
import type { Deps } from './service'

/*
 * «Comprobar» en Consola › IA: llama de verdad al proveedor con la clave GUARDADA (cifrada) y
 * dice si responde, cuánto tardó y cuántos modelos ofrece. Una sola fuente de claves: el panel.
 * Nunca devuelve la clave ni la respuesta del proveedor; deja el último error en la fila.
 */
export async function checkProvider(deps: Deps, provider: AiProvider): Promise<AiProviderCheck> {
  const checkedAt = new Date().toISOString()
  const row = await deps.data.withSystem((tx) => repo.ensureProvider(tx, provider))
  const apiKey = repo.decryptApiKey(deps.cipher, row)
  if (!apiKey) {
    return {
      provider,
      ok: false,
      latencyMs: null,
      modelsCount: 0,
      error: 'not_configured',
      checkedAt,
    }
  }
  const started = Date.now()
  try {
    const models = await listLiveModels(deps.integrations.fetch, provider, apiKey)
    await deps.data.withSystem((tx) =>
      repo.updateProvider(tx, provider, { lastError: null, verifiedAt: new Date() }),
    )
    return {
      provider,
      ok: true,
      latencyMs: Date.now() - started,
      modelsCount: models.length,
      error: null,
      checkedAt,
    }
  } catch (err) {
    const kind = err instanceof ProviderCallError ? err.kind : 'connection'
    const error = kind === 'network' ? 'connection' : kind
    if (err instanceof ProviderCallError) {
      await deps.data.withSystem((tx) =>
        repo.updateProvider(tx, provider, { lastError: err.message }),
      )
    }
    return {
      provider,
      ok: false,
      latencyMs: Date.now() - started,
      modelsCount: 0,
      error,
      checkedAt,
    }
  }
}
