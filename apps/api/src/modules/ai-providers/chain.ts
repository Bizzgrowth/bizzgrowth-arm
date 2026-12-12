import { AI_CHAIN_MAX, AI_PROVIDERS, type AiProvider } from '@inmobiliaria/contracts'
import type { AppDeps } from '../../context'
import type { AiLlmConfig, AiLlmLink } from '../../integrations/ai/client'
import { decryptApiKey, getChain, listProviders } from './repo'

/*
 * Cadena de modelos que viaja en cada turno a la IA (`llm.chain` F2-B). Se lee como
 * sistema y se guarda unos segundos en memoria (un turno no consulta la base de más). Los
 * eslabones de un proveedor apagado, sin clave o con una clave que no se puede descifrar se
 * SALTAN (queda en el log, sin la clave). Sin cadena utilizable → `null`: la IA usa su
 * configuración por variables de entorno. Las claves solo viajan por la red interna API → IA.
 * `base_url` va SIEMPRE en null (la IA usa la dirección oficial de cada proveedor: SSRF). Cada
 * eslabón se valida antes de enviarlo (la IA ignora un bloque `llm` ilegible en `/agent/run` y
 * responde 422 en `/memory/summarize`).
 */

type Deps = Pick<AppDeps, 'data' | 'cipher' | 'logger'>

const TTL_MS = 30_000

interface Cached {
  at: number
  value: Promise<AiLlmConfig | null>
}

const caches = new WeakMap<object, Cached>()

const PROVIDERS: ReadonlySet<string> = new Set(AI_PROVIDERS)
const MODEL_RE = /^[\w.:/@-]{1,200}$/
const KEY_RE = /^[\x21-\x7e]{8,500}$/

/** Eslabón que la IA acepta: proveedor conocido, modelo y clave con forma válida. */
function validLink(provider: string, model: string, apiKey: string): boolean {
  return PROVIDERS.has(provider) && MODEL_RE.test(model) && KEY_RE.test(apiKey)
}

/** Olvida la cadena guardada en memoria (al cambiar claves, proveedores o la cadena). */
export function invalidateLlmChain(deps: Pick<AppDeps, 'data'>): void {
  caches.delete(deps.data)
}

async function load(deps: Deps): Promise<AiLlmConfig | null> {
  const { chain, providers } = await deps.data.withSystem(
    async (tx) => ({ chain: await getChain(tx), providers: await listProviders(tx) }),
    { readOnly: true },
  )
  if (chain.length === 0) return null
  const byProvider = new Map(providers.map((p) => [p.provider, p]))
  const links: AiLlmLink[] = []
  const skipped: string[] = []
  for (const link of chain) {
    const row = byProvider.get(link.provider)
    const apiKey = row?.enabled ? decryptApiKey(deps.cipher, row) : null
    if (!row || !apiKey || !validLink(link.provider, link.model, apiKey)) {
      skipped.push(`${link.provider}/${link.model}`)
      continue
    }
    links.push({
      provider: link.provider as AiProvider,
      model: link.model,
      api_key: apiKey,
      base_url: null,
    })
    if (links.length === AI_CHAIN_MAX) break
  }
  if (skipped.length) {
    deps.logger.warn(
      { skipped },
      'cadena de IA: eslabones saltados (proveedor apagado, sin clave o clave ilegible)',
    )
  }
  return links.length ? { chain: links } : null
}

/** Cadena para el turno (o null = configuración del servidor). Nunca lanza. */
export async function resolveLlmChain(deps: Deps): Promise<AiLlmConfig | null> {
  const now = Date.now()
  const hit = caches.get(deps.data)
  if (hit && now - hit.at < TTL_MS) return hit.value
  const value = load(deps).catch((err: unknown) => {
    deps.logger.warn(
      { err: err instanceof Error ? err.message : String(err) },
      'no se pudo leer la cadena de IA; se usa la configuración del servidor',
    )
    caches.delete(deps.data)
    return null
  })
  caches.set(deps.data, { at: now, value })
  return value
}
