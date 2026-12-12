import {
  AI_PROVIDER_LABELS,
  AI_PROVIDERS,
  type AiAlertTarget,
  type AiModelList,
  type AiProvider,
  type AiProviderStatus,
  type AiRouting,
  type AiSpend,
  type AiSpendTotals,
} from '@inmobiliaria/contracts'
import { delay, type HttpHandler, HttpResponse, http } from 'msw'
import { API_BASE } from '@/lib/env'
import { isPlatformAdmin } from './platform'
import { platformAiImageHandlers } from './platform-ai-images'
import { platformInfraHandlers } from './platform-infra'
import { apiError, json, MOCK_TENANT_ID, minutesAgo, uuid, v1 } from './shared-b'

/*
 * Consola › IA y Configuración › Notificaciones de demostración, para revisarlas en el
 * navegador con `VITE_USE_MOCKS=true`. Estado en memoria (se reinicia al recargar). Claves,
 * correos y números ficticios; el consumo se genera de forma determinista por día.
 */

const p = (path: string) => `${API_BASE}/platform/ai${path}`
const notFound = () =>
  HttpResponse.json(
    { success: false, error: { code: 'NOT_FOUND', message: 'Recurso no encontrado' } },
    { status: 404 },
  )
const guard = async () => {
  await delay(120)
  return isPlatformAdmin() ? null : notFound()
}

const MODELS: Record<AiProvider, [string, number | null, number | null, number | null][]> = {
  deepseek: [
    ['deepseek-flash', 0.3, 0.006, 1.2],
    ['deepseek-v4-pro', 1.32, 0.044, 3.96],
  ],
  openai: [
    ['gpt-5-mini', 0.25, 0.025, 2],
    ['gpt-5.4-mini', 0.75, 0.075, 4.5],
    ['gpt-6.1-terra', 1, 0.05, 5],
  ],
  anthropic: [
    ['claude-haiku-5-5', 0.1, 0.01, 0.5],
    ['claude-sonnet-5-5', 2, 0.1, 10],
  ],
  gemini: [
    ['gemini-3.8-flash', 0.75, 0.075, 3.75],
    ['gemini-3.1-flash-lite', 0.25, 0.025, 1.5],
    ['gemini-3.5-flash-lite', 0.25, 0.025, 1.5],
    ['gemini-2.5-flash', null, null, null],
    ['gemini-exp-nuevo', null, null, null],
  ],
}

const keys: Partial<Record<AiProvider, string>> = { deepseek: 'AB12', openai: 'CD34' }
const enabled: Record<AiProvider, boolean> = {
  deepseek: true,
  openai: true,
  anthropic: true,
  gemini: true,
}
let chain: { provider: AiProvider; model: string }[] = [
  { provider: 'deepseek', model: 'deepseek-flash' },
  { provider: 'openai', model: 'gpt-5-mini' },
]
let windowMinutes = 15
const targets: Record<'platform' | 'tenant', AiAlertTarget[]> = {
  platform: [
    {
      id: uuid(),
      kind: 'email',
      value: 'soporte@plataforma.test',
      label: 'Soporte',
      enabled: true,
      topics: ['ai_failures'],
      createdAt: minutesAgo(900),
      updatedAt: minutesAgo(900),
    },
    {
      id: uuid(),
      kind: 'whatsapp',
      value: '+573000000000',
      label: 'Guardia',
      enabled: false,
      topics: ['ai_failures'],
      createdAt: minutesAgo(600),
      updatedAt: minutesAgo(600),
    },
  ],
  tenant: [
    {
      id: uuid(),
      kind: 'group',
      value: '120363000000000001@g.us',
      label: 'Asesores',
      enabled: true,
      topics: ['appointments', 'attention', 'ai_failures'],
      createdAt: minutesAgo(300),
      updatedAt: minutesAgo(300),
    },
  ],
}

const status = (provider: AiProvider): AiProviderStatus => ({
  provider,
  label: AI_PROVIDER_LABELS[provider],
  hasKey: !!keys[provider],
  keyLast4: keys[provider] ?? null,
  enabled: enabled[provider],
  baseUrl: 'https://api.example.test',
  verifiedAt: keys[provider] ? minutesAgo(45) : null,
  lastError: null,
  balanceSupported: provider === 'deepseek',
  inChain: chain.some((l) => l.provider === provider),
  updatedAt: minutesAgo(45),
})

/** Modelos que el proveedor lista pero no responden con la clave: con su motivo. */
const UNAVAILABLE: Record<string, string> = {
  'gemini-2.5-flash': 'Google Gemini ya no lo ofrece a cuentas nuevas',
  'gpt-6.1-terra': 'OpenAI no lo acepta con esta clave: modelo sin acceso',
}

const modelList = (provider: AiProvider): AiModelList => ({
  provider,
  fetchedAt: new Date().toISOString(),
  cached: false,
  models: MODELS[provider].map(([id, i, c, o]) => ({
    id,
    label: id,
    ...(UNAVAILABLE[id] ? { available: false, reason: UNAVAILABLE[id] } : { available: true }),
    price: i === null ? null : { inputPerMTok: i, cachedInputPerMTok: c, outputPerMTok: o },
  })),
})

const routing = (): AiRouting => ({
  chain,
  source: chain.length ? 'database' : 'environment',
  updatedAt: minutesAgo(30),
  warnings: chain
    .filter((l) => !keys[l.provider])
    .map((l) => `${AI_PROVIDER_LABELS[l.provider]} no tiene clave: ${l.model} se salta`),
})

const zero = (): AiSpendTotals => ({
  turns: 0,
  backupTurns: 0,
  failedTurns: 0,
  tokensIn: 0,
  tokensOut: 0,
  tokensThought: 0,
  tokensCached: 0,
  costUsd: 0,
  unpricedTokens: 0,
})
const add = (a: AiSpendTotals, b: AiSpendTotals) => {
  for (const k of Object.keys(zero()) as (keyof AiSpendTotals)[]) a[k] += b[k]
}
function dayUsage(ymd: string, provider: string, model: string): AiSpendTotals {
  const seed = [...`${ymd}${model}`].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) % 9973, 7)
  if (provider === 'gemini' && model !== 'gemini-exp-nuevo') return zero()
  const base = provider === 'deepseek' ? 90 : provider === 'openai' ? 18 : 6
  const turns = Math.round(base * (0.6 + (seed % 80) / 100))
  const tokensIn = turns * 5200
  const tokensCached = Math.round(tokensIn * 0.35)
  const tokensOut = turns * 310
  const price = MODELS[provider as AiProvider]?.find(([id]) => id === model)
  const priced = price && price[1] !== null && price[3] !== null
  const costUsd = priced
    ? ((tokensIn - tokensCached) * (price[1] ?? 0) +
        tokensCached * (price[2] ?? 0) +
        tokensOut * (price[3] ?? 0)) /
      1e6
    : 0
  return {
    turns,
    backupTurns: provider === 'openai' ? Math.round(turns * 0.4) : 0,
    failedTurns: seed % 17 === 0 ? 1 : 0,
    tokensIn,
    tokensOut,
    tokensThought: Math.round(tokensOut * 0.2),
    tokensCached,
    costUsd,
    unpricedTokens: priced ? 0 : tokensIn + tokensOut,
  }
}

const startOf = (ymd: string, bucket: string) => {
  const d = new Date(`${ymd}T00:00:00Z`)
  if (bucket === 'week') d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7))
  if (bucket === 'month') d.setUTCDate(1)
  if (bucket === 'year') d.setUTCMonth(0, 1)
  return d.toISOString().slice(0, 10)
}

let fx: { usdCop: number; rateDate: string; updatedAt: string } | null = null

function spend(url: URL): AiSpend {
  const from = url.searchParams.get('from') ?? ''
  const to = url.searchParams.get('to') ?? ''
  const bucket = (url.searchParams.get('bucket') ?? 'day') as AiSpend['bucket']
  const fp = url.searchParams.get('provider')
  const fm = url.searchParams.get('model')
  const today = new Date().toISOString().slice(0, 10)
  const totals = zero()
  const series = new Map<string, AiSpendTotals>()
  const byProvider = new Map<string, AiSpendTotals>()
  const byModel = new Map<
    string,
    AiSpendTotals & { provider: string; model: string; priced: boolean }
  >()
  for (
    let d = new Date(`${from}T00:00:00Z`);
    d.toISOString().slice(0, 10) <= to;
    d.setUTCDate(d.getUTCDate() + 1)
  ) {
    const ymd = d.toISOString().slice(0, 10)
    const s = startOf(ymd, bucket)
    if (!series.has(s)) series.set(s, zero())
    if (ymd > today) continue
    for (const provider of AI_PROVIDERS) {
      if (fp && fp !== provider) continue
      for (const [model, input] of MODELS[provider]) {
        if (fm && fm !== model) continue
        const u = dayUsage(ymd, provider, model)
        if (!u.turns) continue
        add(totals, u)
        add(series.get(s) as AiSpendTotals, u)
        if (!byProvider.has(provider)) byProvider.set(provider, zero())
        add(byProvider.get(provider) as AiSpendTotals, u)
        const k = `${provider}/${model}`
        if (!byModel.has(k)) byModel.set(k, { ...zero(), provider, model, priced: input !== null })
        add(byModel.get(k) as AiSpendTotals, u)
      }
    }
  }
  const byCost = (a: AiSpendTotals, b: AiSpendTotals) => b.costUsd - a.costUsd
  return {
    from,
    to,
    bucket,
    totals,
    series: [...series.entries()].map(([start, t]) => ({ start, ...t })),
    byProvider: [...byProvider.entries()].map(([provider, t]) => ({ provider, ...t })).sort(byCost),
    byModel: [...byModel.values()].sort(byCost),
    byTenant: totals.turns
      ? [{ tenantId: MOCK_TENANT_ID, tenantName: 'Inmobiliaria Demo', ...totals }]
      : [],
  }
}

type Owner = 'platform' | 'tenant'
async function body<T>(request: Request): Promise<T> {
  return (await request.json().catch(() => ({}))) as T
}

/** La plataforma solo admite fallas de la IA y avisos del servidor (como la API). */
const platformTopics = (t?: AiAlertTarget['topics']): AiAlertTarget['topics'] => {
  const kept = (t ?? []).filter((x) => x === 'ai_failures' || x === 'infra')
  return kept.length ? kept : ['ai_failures']
}

function targetHandlers(owner: Owner, base: (path: string) => string): HttpHandler[] {
  const check =
    owner === 'platform'
      ? guard
      : async () => {
          await delay(100)
          return null
        }
  return [
    http.get(
      base(''),
      async () =>
        (await check()) ?? json({ targets: targets[owner], windowMinutes, emailConfigured: false }),
    ),
    http.post(base('/targets'), async ({ request }) => {
      const denied = await check()
      if (denied) return denied
      const b = await body<{
        kind: AiAlertTarget['kind']
        value: string
        label?: string | null
        topics?: AiAlertTarget['topics']
      }>(request)
      const t: AiAlertTarget = {
        id: uuid(),
        kind: b.kind,
        value: b.value.trim(),
        label: b.label ?? null,
        enabled: true,
        topics:
          owner === 'platform'
            ? platformTopics(b.topics)
            : (b.topics ?? ['appointments', 'attention', 'ai_failures']),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
      targets[owner].push(t)
      return json(t, 201)
    }),
    http.patch(base('/targets/:id'), async ({ request, params }) => {
      const denied = await check()
      if (denied) return denied
      const t = targets[owner].find((x) => x.id === params.id)
      if (!t) return notFound()
      Object.assign(t, await body<Partial<AiAlertTarget>>(request), {
        updatedAt: new Date().toISOString(),
      })
      return json(t)
    }),
    http.delete(base('/targets/:id'), async ({ params }) => {
      const denied = await check()
      if (denied) return denied
      targets[owner] = targets[owner].filter((x) => x.id !== params.id)
      return json({ id: String(params.id), deleted: true })
    }),
    http.post(base('/targets/:id/test'), async ({ params }) => {
      const denied = await check()
      if (denied) return denied
      const t = targets[owner].find((x) => x.id === params.id)
      if (!t) return notFound()
      return json({
        status: !t.enabled ? 'disabled' : t.kind === 'email' ? 'not_configured' : 'sent',
      })
    }),
  ]
}

export const platformAiHandlers: HttpHandler[] = [
  http.get(p('/providers'), async () => (await guard()) ?? json(AI_PROVIDERS.map(status))),
  http.put(p('/providers/:provider/key'), async ({ request, params }) => {
    const denied = await guard()
    if (denied) return denied
    const provider = params.provider as AiProvider
    const { apiKey } = await body<{ apiKey: string }>(request)
    if (!apiKey || apiKey.length < 12) {
      return apiError(
        400,
        'BAD_REQUEST',
        `${AI_PROVIDER_LABELS[provider]} rechazó la clave: no es válida, venció o no tiene permiso`,
      )
    }
    keys[provider] = apiKey.slice(-4)
    return json({ provider: status(provider), models: modelList(provider) })
  }),
  http.delete(p('/providers/:provider/key'), async ({ params }) => {
    const denied = await guard()
    if (denied) return denied
    const provider = params.provider as AiProvider
    delete keys[provider]
    chain = chain.filter((l) => l.provider !== provider)
    return json(status(provider))
  }),
  http.patch(p('/providers/:provider'), async ({ request, params }) => {
    const denied = await guard()
    if (denied) return denied
    const provider = params.provider as AiProvider
    enabled[provider] = (await body<{ enabled: boolean }>(request)).enabled
    return json(status(provider))
  }),
  http.get(
    p('/providers/:provider/models'),
    async ({ params }) => (await guard()) ?? json(modelList(params.provider as AiProvider)),
  ),
  http.post(p('/providers/:provider/check'), async ({ params }) => {
    const denied = await guard()
    if (denied) return denied
    const provider = params.provider as AiProvider
    const models = modelList(provider).models.length
    return json({
      provider,
      ok: models > 0,
      latencyMs: models > 0 ? 420 : null,
      modelsCount: models,
      error: models > 0 ? null : 'not_configured',
      checkedAt: new Date().toISOString(),
    })
  }),
  http.get(p('/providers/:provider/balance'), async ({ params }) => {
    const denied = await guard()
    if (denied) return denied
    const checkedAt = new Date().toISOString()
    if (params.provider === 'deepseek') {
      return json({
        supported: true,
        available: true,
        balances: [{ currency: 'USD', total: 18.42, granted: 0, toppedUp: 18.42 }],
        checkedAt,
      })
    }
    return json({
      supported: false,
      reason: `${AI_PROVIDER_LABELS[params.provider as AiProvider]} no muestra el saldo con una clave normal de la API.`,
      alternative: 'Míralo en la consola del proveedor › Billing.',
      checkedAt,
    })
  }),
  http.get(p('/routing'), async () => (await guard()) ?? json(routing())),
  http.put(p('/routing'), async ({ request }) => {
    const denied = await guard()
    if (denied) return denied
    chain = (await body<{ chain: typeof chain }>(request)).chain
    return json(routing())
  }),
  http.put(p('/prices'), async ({ request }) => {
    const denied = await guard()
    if (denied) return denied
    const b = await body<{
      provider: AiProvider
      model: string
      inputPerMTok: number | null
      cachedInputPerMTok: number | null
      outputPerMTok: number | null
    }>(request)
    const row = MODELS[b.provider].find(([id]) => id === b.model)
    if (row) {
      row[1] = b.inputPerMTok
      row[2] = b.cachedInputPerMTok
      row[3] = b.outputPerMTok
    }
    return json({
      ...b,
      sourceUrl: null,
      verifiedAt: new Date().toISOString().slice(0, 10),
      note: null,
      updatedAt: new Date().toISOString(),
    })
  }),
  http.get(p('/fx-rate'), async () => (await guard()) ?? json(fx)),
  http.put(p('/fx-rate'), async ({ request }) => {
    const denied = await guard()
    if (denied) return denied
    const b = await body<{ usdCop: number; rateDate: string }>(request)
    fx = { ...b, updatedAt: new Date().toISOString() }
    return json(fx)
  }),
  http.get(
    p('/spend'),
    async ({ request }) => (await guard()) ?? json(spend(new URL(request.url))),
  ),
  http.patch(p('/alerts'), async ({ request }) => {
    const denied = await guard()
    if (denied) return denied
    windowMinutes = (await body<{ windowMinutes: number }>(request)).windowMinutes
    return json({ targets: targets.platform, windowMinutes, emailConfigured: false })
  }),
  ...targetHandlers('platform', (path) => p(`/alerts${path}`)),
  ...targetHandlers('tenant', (path) => v1(`/tenant/ai-alerts${path}`)),
  http.get(v1('/tenant/ai-alerts/groups'), async () =>
    json({
      available: true,
      groups: [
        { id: '120363000000000001@g.us', name: 'Asesores' },
        { id: '120363000000000002@g.us', name: 'Gerencia' },
      ],
    }),
  ),
  ...platformInfraHandlers,
  ...platformAiImageHandlers,
]
