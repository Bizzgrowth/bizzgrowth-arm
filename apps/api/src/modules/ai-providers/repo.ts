import type { AiModelPriceInput, AiProvider } from '@inmobiliaria/contracts'
import { asc, eq, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { aiFxRate, aiModelPrices, aiProviders, aiRouting } from '../../db/schema'
import type { Cipher } from '../../lib/crypto'

/*
 * Acceso a las tablas de plataforma de la IA. Siempre como sistema (`app_admin`):
 * son tablas sin tenant con RLS forzada y sin políticas (migración 0331).
 */

export type ProviderRow = typeof aiProviders.$inferSelect
export type RoutingRow = typeof aiRouting.$inferSelect
export type PriceRow = typeof aiModelPrices.$inferSelect

/** Liga la clave cifrada a SU proveedor: copiarla a otra fila hace fallar el descifrado. */
export const providerAad = (provider: AiProvider) => `platform:ai-provider:${provider}`

export const encryptApiKey = (cipher: Cipher, provider: AiProvider, apiKey: string) =>
  cipher.encrypt(apiKey, providerAad(provider))

/** Clave descifrada (o null si no hay o no se puede descifrar: rotación incompleta, copia…). */
export function decryptApiKey(cipher: Pick<Cipher, 'decrypt'>, row: ProviderRow): string | null {
  if (!row.apiKeyEncrypted) return null
  try {
    return cipher.decrypt(row.apiKeyEncrypted, providerAad(row.provider as AiProvider))
  } catch {
    return null
  }
}

export const listProviders = (tx: Tx) =>
  tx.select().from(aiProviders).orderBy(asc(aiProviders.provider))

export async function findProvider(tx: Tx, provider: AiProvider): Promise<ProviderRow | null> {
  const [row] = await tx.select().from(aiProviders).where(eq(aiProviders.provider, provider))
  return row ?? null
}

/** La fila existe siempre (las 4 las siembra la migración 0331). */
export async function ensureProvider(tx: Tx, provider: AiProvider): Promise<ProviderRow> {
  const row = await findProvider(tx, provider)
  if (!row) throw new Error(`proveedor ${provider} sin fila`)
  return row
}

export async function updateProvider(
  tx: Tx,
  provider: AiProvider,
  patch: Partial<Omit<typeof aiProviders.$inferInsert, 'provider'>>,
): Promise<ProviderRow> {
  await ensureProvider(tx, provider)
  const [row] = await tx
    .update(aiProviders)
    .set(patch)
    .where(eq(aiProviders.provider, provider))
    .returning()
  if (!row) throw new Error(`proveedor ${provider} sin fila`)
  return row
}

export const getChain = (tx: Tx) => tx.select().from(aiRouting).orderBy(asc(aiRouting.position))

export async function replaceChain(
  tx: Tx,
  links: { provider: AiProvider; model: string }[],
  updatedBy: string | null,
): Promise<void> {
  await tx.delete(aiRouting)
  if (links.length === 0) return
  await tx
    .insert(aiRouting)
    .values(
      links.map((l, i) => ({ position: i + 1, provider: l.provider, model: l.model, updatedBy })),
    )
}

/** Quita de la cadena los eslabones de un proveedor y reordena (1, 2, 3…). Devuelve cuántos. */
export async function dropProviderFromChain(
  tx: Tx,
  provider: AiProvider,
  updatedBy: string | null,
): Promise<number> {
  const chain = await getChain(tx)
  const kept = chain.filter((l) => l.provider !== provider)
  if (kept.length === chain.length) return 0
  await replaceChain(
    tx,
    kept.map((l) => ({ provider: l.provider as AiProvider, model: l.model })),
    updatedBy,
  )
  return chain.length - kept.length
}

export const listPrices = (tx: Tx) =>
  tx.select().from(aiModelPrices).orderBy(asc(aiModelPrices.provider), asc(aiModelPrices.model))

export async function upsertPrice(
  tx: Tx,
  input: AiModelPriceInput,
  updatedBy: string | null,
  today: string,
): Promise<PriceRow> {
  const values = {
    inputPerMTok: input.inputPerMTok,
    cachedInputPerMTok: input.cachedInputPerMTok,
    outputPerMTok: input.outputPerMTok,
    ...(input.sourceUrl !== undefined ? { sourceUrl: input.sourceUrl } : {}),
    ...(input.note !== undefined ? { note: input.note || null } : {}),
    verifiedAt: today,
    updatedBy,
  }
  const [row] = await tx
    .insert(aiModelPrices)
    .values({ provider: input.provider, model: input.model, ...values })
    .onConflictDoUpdate({
      target: [aiModelPrices.provider, aiModelPrices.model],
      set: { ...values, updatedAt: sql`now()` },
    })
    .returning()
  if (!row) throw new Error('no se guardó el precio')
  return row
}

export async function getFxRate(tx: Tx) {
  const [row] = await tx.select().from(aiFxRate).where(eq(aiFxRate.id, 1))
  return row ?? null
}

export async function upsertFxRate(
  tx: Tx,
  input: { usdCop: number; rateDate: string },
  updatedBy: string | null,
) {
  const values = { usdCop: input.usdCop, rateDate: input.rateDate, updatedBy }
  const [row] = await tx
    .insert(aiFxRate)
    .values({ id: 1, ...values })
    .onConflictDoUpdate({ target: aiFxRate.id, set: { ...values, updatedAt: sql`now()` } })
    .returning()
  if (!row) throw new Error('no se guardó la tasa')
  return row
}
