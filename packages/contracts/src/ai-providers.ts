import { z } from 'zod'
import { isoDateSchema, isoDateTimeSchema } from './common'

/*
 * PROVEEDORES DE IA DE LA PLATAFORMA (docs/arquitectura/IA-PROVEEDORES.md). La
 * plataforma paga los modelos: las claves, la cadena de respaldo y los precios los ve y edita
 * SOLO el superadministrador en la consola (`/plataforma/ia`). Ninguna clave completa vuelve
 * jamás por la API (solo «sí/no» y sus últimos 4 caracteres).
 *
 *   GET    /platform/ai/providers                     → AiProviderStatus[]
 *   PUT    /platform/ai/providers/:provider/key       AiProviderKeyInput → AiProviderKeyResult (valida en vivo)
 *   DELETE /platform/ai/providers/:provider/key       → AiProviderStatus (sus eslabones salen de la cadena)
 *   PATCH  /platform/ai/providers/:provider           AiProviderUpdateInput → AiProviderStatus
 *   GET    /platform/ai/providers/:provider/models    ?refresh → AiModelList (en vivo, caché de minutos)
 *   GET    /platform/ai/providers/:provider/balance   → AiBalance (solo DeepSeek lo expone)
 *   GET    /platform/ai/routing                       → AiRouting
 *   PUT    /platform/ai/routing                       AiRoutingInput → AiRouting
 *   GET    /platform/ai/prices                        → AiModelPrice[]
 *   PUT    /platform/ai/prices                        AiModelPriceInput → AiModelPrice
 *   GET    /platform/ai/spend                         AiSpendQuery → AiSpend
 */

export const AI_PROVIDERS = ['deepseek', 'openai', 'anthropic', 'gemini'] as const
export const aiProviderSchema = z.enum(AI_PROVIDERS)
export type AiProvider = z.infer<typeof aiProviderSchema>

export const AI_PROVIDER_LABELS: Record<AiProvider, string> = {
  deepseek: 'DeepSeek',
  openai: 'OpenAI',
  anthropic: 'Anthropic (Claude)',
  gemini: 'Google Gemini',
}

/** Eslabones de la cadena: el principal + hasta 3 respaldos. */
export const AI_CHAIN_MAX = 4

/** Por qué falló un eslabón (lo informa el servicio de IA en `usage.attempts[].error`). */
export const AI_LLM_ERROR_KINDS = [
  'auth',
  'rate_limit',
  'server',
  'timeout',
  'connection',
  'bad_request',
] as const
export type AiLlmErrorKind = (typeof AI_LLM_ERROR_KINDS)[number]

export const aiProviderParamSchema = z.object({ provider: aiProviderSchema })

const nullableIso = isoDateTimeSchema.nullable()

export const aiProviderStatusSchema = z.object({
  provider: aiProviderSchema,
  label: z.string(),
  hasKey: z.boolean(),
  /** Últimos 4 caracteres de la clave (para reconocerla); nunca la clave. */
  keyLast4: z.string().nullable(),
  enabled: z.boolean(),
  /** Dirección de la API del proveedor (siempre la oficial, fija). */
  baseUrl: z.string(),
  verifiedAt: nullableIso,
  /** Último error al validar o consultar (texto propio, sin la respuesta del proveedor). */
  lastError: z.string().nullable(),
  /** ¿El proveedor permite consultar el saldo con una clave normal? */
  balanceSupported: z.boolean(),
  /** ¿Algún eslabón de la cadena usa este proveedor? */
  inChain: z.boolean(),
  updatedAt: nullableIso,
})
export type AiProviderStatus = z.infer<typeof aiProviderStatusSchema>

export const aiProviderKeyInputSchema = z.strictObject({
  apiKey: z
    .string()
    .trim()
    .min(8, 'La clave es demasiado corta')
    .max(500, 'La clave es demasiado larga')
    .regex(/^[\x21-\x7e]+$/, 'La clave no puede tener espacios ni caracteres especiales'),
})
export type AiProviderKeyInput = z.infer<typeof aiProviderKeyInputSchema>

/**
 * Solo encender/apagar. La dirección de cada proveedor es la OFICIAL y fija (SSRF: la clave
 * viaja a esa dirección; nada de direcciones libres, ni siquiera para el superadministrador).
 */
export const aiProviderUpdateSchema = z.strictObject({ enabled: z.boolean() })
export type AiProviderUpdateInput = z.infer<typeof aiProviderUpdateSchema>

export const aiPriceSchema = z.object({
  inputPerMTok: z.number().nonnegative().nullable(),
  cachedInputPerMTok: z.number().nonnegative().nullable(),
  outputPerMTok: z.number().nonnegative().nullable(),
})
export type AiPrice = z.infer<typeof aiPriceSchema>

export const aiModelSchema = z.object({
  id: z.string(),
  label: z.string(),
  /**
   * Resultado de la llamada de prueba con la clave: `true` responde, `false` el proveedor
   * lo lista pero no responde (con `reason`), ausente = no se pudo verificar.
   */
  available: z.boolean().optional(),
  reason: z.string().optional(),
  /** Precio guardado (null = «sin precio, edítalo»). */
  price: aiPriceSchema.nullable(),
})
export type AiModel = z.infer<typeof aiModelSchema>

export const aiModelListSchema = z.object({
  provider: aiProviderSchema,
  models: z.array(aiModelSchema),
  fetchedAt: isoDateTimeSchema,
  /** La lista salió de la caché (unos minutos) y no de una consulta nueva. */
  cached: z.boolean(),
})
export type AiModelList = z.infer<typeof aiModelListSchema>

export const aiModelsQuerySchema = z.object({
  refresh: z
    .enum(['true', 'false', '1', '0'])
    .transform((v) => v === 'true' || v === '1')
    .optional(),
})

export const aiProviderKeyResultSchema = z.object({
  provider: aiProviderStatusSchema,
  models: aiModelListSchema,
})
export type AiProviderKeyResult = z.infer<typeof aiProviderKeyResultSchema>

const amount = z.number()
export const aiBalanceSchema = z.discriminatedUnion('supported', [
  z.object({
    supported: z.literal(true),
    /** El proveedor dice que hay saldo suficiente para seguir llamando. */
    available: z.boolean(),
    balances: z.array(
      z.object({
        currency: z.string(),
        total: amount,
        granted: amount,
        toppedUp: amount,
      }),
    ),
    checkedAt: isoDateTimeSchema,
  }),
  z.object({
    supported: z.literal(false),
    /** Por qué no se puede ver aquí (en español claro). */
    reason: z.string(),
    /** Dónde verlo (consola del proveedor) u otra vía oficial a futuro. */
    alternative: z.string().nullable(),
    checkedAt: isoDateTimeSchema,
  }),
])
export type AiBalance = z.infer<typeof aiBalanceSchema>

export const aiChainLinkSchema = z.object({
  provider: aiProviderSchema,
  model: z.string(),
})
export type AiChainLink = z.infer<typeof aiChainLinkSchema>

export const AI_ROUTING_SOURCES = ['database', 'environment'] as const

export const aiRoutingSchema = z.object({
  chain: z.array(aiChainLinkSchema),
  /** `environment` = no hay cadena guardada: la IA usa su configuración del servidor. */
  source: z.enum(AI_ROUTING_SOURCES),
  updatedAt: nullableIso,
  /** Eslabones que hoy se saltarían (proveedor apagado o sin clave). */
  warnings: z.array(z.string()),
})
export type AiRouting = z.infer<typeof aiRoutingSchema>

const modelIdSchema = z
  .string()
  .trim()
  .min(1, 'Elige un modelo')
  .max(200)
  .regex(/^[\w.:/@-]+$/, 'Modelo inválido')

export const aiRoutingInputSchema = z.strictObject({
  /** Vacía = volver a la configuración del servidor. */
  chain: z
    .array(z.strictObject({ provider: aiProviderSchema, model: modelIdSchema }))
    .max(AI_CHAIN_MAX, `Máximo ${AI_CHAIN_MAX} modelos (el principal y 3 respaldos)`)
    .refine((c) => new Set(c.map((l) => `${l.provider}/${l.model}`)).size === c.length, {
      message: 'Un mismo modelo no puede repetirse en la cadena',
    }),
})
export type AiRoutingInput = z.infer<typeof aiRoutingInputSchema>

export const aiModelPriceSchema = aiPriceSchema.extend({
  provider: aiProviderSchema,
  model: z.string(),
  sourceUrl: z.string().nullable(),
  verifiedAt: isoDateSchema.nullable(),
  note: z.string().nullable(),
  updatedAt: isoDateTimeSchema,
})
export type AiModelPrice = z.infer<typeof aiModelPriceSchema>

/** USD por millón de tokens (hasta 6 decimales; tope holgado contra errores de dedo). */
const priceInput = z.number().min(0, 'No puede ser negativo').max(10_000).nullable()

export const aiModelPriceInputSchema = z.strictObject({
  provider: aiProviderSchema,
  model: modelIdSchema,
  inputPerMTok: priceInput,
  cachedInputPerMTok: priceInput,
  outputPerMTok: priceInput,
  sourceUrl: z
    .string()
    .trim()
    .max(500)
    .refine((v) => /^https:\/\/[a-z0-9.-]+(:\d+)?(\/\S*)?$/i.test(v), 'Usa una dirección https://')
    .nullable()
    .optional(),
  note: z.string().trim().max(300).nullable().optional(),
})
export type AiModelPriceInput = z.infer<typeof aiModelPriceInputSchema>

/** Agrupación de la serie de gasto. */
export const AI_SPEND_BUCKETS = ['day', 'week', 'month', 'year'] as const
export type AiSpendBucket = (typeof AI_SPEND_BUCKETS)[number]
/** Rango máximo consultable (5 años) y puntos máximos por serie diaria. */
export const AI_SPEND_MAX_DAYS = 1830
export const AI_SPEND_MAX_DAILY_POINTS = 400

const dayCount = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1

export const aiSpendQuerySchema = z
  .object({
    /** Primer y último día (inclusive) en la zona horaria de cada inmobiliaria. */
    from: isoDateSchema,
    to: isoDateSchema,
    bucket: z.enum(AI_SPEND_BUCKETS).default('day'),
    provider: aiProviderSchema.optional(),
    model: z.string().trim().min(1).max(200).optional(),
    tenantId: z.uuid('Identificador inválido').optional(),
  })
  .refine((q) => q.from <= q.to, { message: 'La fecha inicial va antes de la final', path: ['to'] })
  .refine((q) => dayCount(q.from, q.to) <= AI_SPEND_MAX_DAYS, {
    message: 'El rango máximo es de 5 años',
    path: ['from'],
  })
  .refine((q) => q.bucket !== 'day' || dayCount(q.from, q.to) <= AI_SPEND_MAX_DAILY_POINTS, {
    message: `Para más de ${AI_SPEND_MAX_DAILY_POINTS} días agrupa por semana, mes o año`,
    path: ['bucket'],
  })
export type AiSpendQuery = z.infer<typeof aiSpendQuerySchema>
export type AiSpendQueryInput = z.input<typeof aiSpendQuerySchema>

const count = z.number().int().nonnegative()

export const aiSpendTotalsSchema = z.object({
  /** Turnos que terminó este modelo (o el último que lo intentó). */
  turns: count,
  /** Turnos que respondió un respaldo porque el principal falló. */
  backupTurns: count,
  /** Turnos que terminaron con el mensaje de contingencia (ningún modelo respondió). */
  failedTurns: count,
  tokensIn: count,
  tokensOut: count,
  tokensThought: count,
  tokensCached: count,
  /** Costo estimado en USD con `ai_model_prices` (los modelos sin precio cuentan 0). */
  costUsd: z.number().nonnegative(),
  /** Tokens de modelos SIN precio (el costo queda corto en esa medida). */
  unpricedTokens: count,
})
export type AiSpendTotals = z.infer<typeof aiSpendTotalsSchema>

export const aiSpendSchema = z.object({
  from: isoDateSchema,
  to: isoDateSchema,
  bucket: z.enum(AI_SPEND_BUCKETS),
  totals: aiSpendTotalsSchema,
  /** Un punto por día/semana/mes/año del rango (los vacíos en cero). */
  series: z.array(aiSpendTotalsSchema.extend({ start: isoDateSchema })),
  byProvider: z.array(aiSpendTotalsSchema.extend({ provider: z.string() })),
  byModel: z.array(
    aiSpendTotalsSchema.extend({ provider: z.string(), model: z.string(), priced: z.boolean() }),
  ),
  byTenant: z.array(aiSpendTotalsSchema.extend({ tenantId: z.uuid(), tenantName: z.string() })),
})
export type AiSpend = z.infer<typeof aiSpendSchema>

/** Comprobar que la clave guardada de un proveedor responde de verdad (Consola › IA). */
export const AI_PROVIDER_CHECK_ERRORS = [
  'auth',
  'no_balance',
  'rate_limit',
  'server',
  'connection',
  'not_configured',
] as const
export const aiProviderCheckSchema = z.object({
  provider: aiProviderSchema,
  ok: z.boolean(),
  /** Milisegundos que tardó el proveedor en responder. */
  latencyMs: z.number().int().nullable(),
  /** Modelos que ofrece con esa clave. */
  modelsCount: z.number().int(),
  error: z.enum(AI_PROVIDER_CHECK_ERRORS).nullable(),
  checkedAt: isoDateTimeSchema,
})
export type AiProviderCheck = z.infer<typeof aiProviderCheckSchema>

/**
 * tasa USD→COP configurable (sin servicios externos). `null` = sin tasa: solo se muestra USD.
 *   GET /platform/ai/fx-rate → AiFxRate | null      PUT /platform/ai/fx-rate AiFxRateInput → AiFxRate
 */
export const aiFxRateSchema = z.object({
  usdCop: z.number().positive(),
  rateDate: isoDateSchema,
  updatedAt: nullableIso,
})
export type AiFxRate = z.infer<typeof aiFxRateSchema>

export const aiFxRateInputSchema = z.strictObject({
  usdCop: z.number().positive('Debe ser mayor que cero').max(100_000, 'Tasa demasiado alta'),
  rateDate: isoDateSchema,
})
export type AiFxRateInput = z.infer<typeof aiFxRateInputSchema>
