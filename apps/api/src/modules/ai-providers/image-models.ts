import {
  type AiImageRouting,
  type AiImageRoutingInput,
  COPILOT_IMAGE_MODEL_DEFAULT,
  COPILOT_IMAGE_MODEL_FALLBACK,
} from '@inmobiliaria/contracts'
import { asc } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { aiImageRouting } from '../../db/schema'
import { errors } from '../../lib/errors'
import { auditPlatform, type PlatformScope } from '../platform/service/common'
import { DEFAULT_BASE_URLS } from './catalog'
import { decryptApiKey, findProvider, listPrices } from './repo'
import type { Deps } from './service'
import { probeModel } from './verify'

/*
 * «MODELO PARA IMÁGENES» de la Consola › IA (superadministrador), separado de la cadena de
 * texto (que sigue con DeepSeek primero): el modelo de Gemini Image y su respaldo. Al guardar cada
 * modelo se VERIFICA con una llamada real mínima (texto «ok», 4 tokens: no genera imagen ni
 * cuesta una) con la clave de Gemini de la consola. El modelo NUNCA se supone: sin uno guardado
 * (y por lo tanto verificado) las imágenes no funcionan y el copiloto dice que falta configurarlo.
 * Los valores por defecto solo son la SUGERENCIA del panel.
 */

const IMAGE_MODEL = /(image|nano-banana)/i
const NOT_IMAGE = /(imagen|veo|embedding|tts|live|audio)/i
const SUGGESTED = [COPILOT_IMAGE_MODEL_DEFAULT, COPILOT_IMAGE_MODEL_FALLBACK]
/** Tokens de salida de una imagen 1K (tabla oficial de Gemini Image). */
const TOKENS_1K = 1120

type ImageDeps = Pick<Deps, 'data' | 'cipher' | 'integrations'>

async function chainOf(tx: Tx) {
  return tx.select().from(aiImageRouting).orderBy(asc(aiImageRouting.position))
}

/** Clave de Gemini de la consola (encendida y legible) o null. */
async function geminiKey(deps: ImageDeps, tx: Tx): Promise<string | null> {
  const row = await findProvider(tx, 'gemini')
  return row?.enabled ? decryptApiKey(deps.cipher, row) : null
}

/**
 * Lo que viaja en cada imagen: modelos y clave de la consola (sin clave guardada, la IA usa su
 * GOOGLE_API_KEY). null = no hay modelo de imagen configurado: la función no se ofrece.
 */
export async function resolveImageModels(
  deps: ImageDeps,
): Promise<{ models: string[]; api_key: string | null } | null> {
  return deps.data.withSystem(
    async (tx) => {
      const rows = await chainOf(tx)
      if (!rows.length) return null
      return { models: rows.map((r) => r.model), api_key: await geminiKey(deps, tx) }
    },
    { readOnly: true },
  )
}

/** Modelos de imagen que lista Google para la clave (sin verificar; la consola elige de aquí). */
async function listImageModels(deps: ImageDeps, apiKey: string) {
  const base = DEFAULT_BASE_URLS.gemini.replace(/\/+$/, '')
  try {
    const res = await deps.integrations.fetch(`${base}/models?pageSize=1000`, {
      headers: { Accept: 'application/json', 'x-goog-api-key': apiKey },
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) return []
    const body = (await res.json()) as { models?: { name?: string; displayName?: string }[] }
    return (body.models ?? [])
      .map((m) => ({
        id: String(m.name ?? '').replace(/^models\//, ''),
        label: String(m.displayName ?? m.name ?? ''),
      }))
      .filter((m) => IMAGE_MODEL.test(m.id) && !NOT_IMAGE.test(m.id))
      .sort((a, b) => a.id.localeCompare(b.id))
  } catch {
    return []
  }
}

export async function getImageRouting(deps: ImageDeps): Promise<AiImageRouting> {
  const { rows, key, prices } = await deps.data.withSystem(
    async (tx) => ({
      rows: await chainOf(tx),
      key: await geminiKey(deps, tx),
      prices: (await listPrices(tx)).filter((p) => p.provider === 'gemini'),
    }),
    { readOnly: true },
  )
  const available = key ? await listImageModels(deps, key) : []
  const models = rows.map((r) => r.model)
  const priceOf = (model: string) => {
    const p = prices.find((x) => x.model === model)
    return p?.outputPerMTok == null ? null : (Number(p.outputPerMTok) * TOKENS_1K) / 1_000_000
  }
  return {
    models,
    source: rows.length ? 'database' : 'none',
    suggested: SUGGESTED,
    prices: [...new Set([...models, ...SUGGESTED])].map((model) => ({
      model,
      usdPerImage: priceOf(model),
    })),
    updatedAt: rows.length
      ? new Date(Math.max(...rows.map((r) => r.updatedAt.getTime()))).toISOString()
      : null,
    available,
    warnings: [
      ...(key
        ? []
        : [
            'Gemini no tiene clave en la consola o está apagado: guarda su clave para verificar y usar el modelo de imágenes.',
          ]),
      ...(rows.length
        ? []
        : [
            'Sin modelo para imágenes: el copiloto responde que falta configurarlo aquí (sugerido: gemini-nano-banana-2.1 con respaldo gemini-3.1-flash-lite-image).',
          ]),
    ],
  }
}

export async function setImageRouting(
  deps: ImageDeps,
  scope: PlatformScope,
  input: AiImageRoutingInput,
): Promise<AiImageRouting> {
  const key = await deps.data.withSystem((tx) => geminiKey(deps, tx), { readOnly: true })
  if (!key) {
    throw errors.badRequest('Primero guarda la clave de Gemini: con ella se verifica cada modelo.')
  }
  // que Google LISTE un modelo no significa que responda con esta clave.
  for (const model of input.models) {
    const check = await probeModel(deps.integrations.fetch, 'gemini', model, key ?? '')
    if (check.available === false) {
      throw errors.badRequest(`${model}: ${check.reason ?? 'no responde con esta clave'}`)
    }
  }
  await deps.data.withSystem(async (tx) => {
    const before = await chainOf(tx)
    await tx.delete(aiImageRouting)
    if (input.models.length) {
      await tx.insert(aiImageRouting).values(
        input.models.map((model, i) => ({
          position: i + 1,
          model,
          updatedBy: scope.actor.userId,
        })),
      )
    }
    await auditPlatform(tx, scope, {
      tenantId: null,
      action: 'ai_image_routing.updated',
      entity: 'ai_image_routing',
      entityId: 'gemini',
      diff: { from: before.map((r) => r.model), to: input.models },
    })
  })
  return getImageRouting(deps)
}
