import type { AiSpend, AssistantTestChatResult } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createSqlClient } from '../../../src/db/client'
import type { AgentUsage } from '../../../src/integrations/ai/client'
import { buildTestApp, fakeAi, type TestApp } from '../../../src/integrations/testing'
import { localParts } from '../../../src/modules/appointments/rules'
import { FAKE_KEYS, fakeAiProvidersHttp, resetAiPlatform } from '../../support/ai-providers-fakes'
import { urls } from '../../support/db/helpers'
import { type Client, cleanupTestData, ORIGIN, registerTenant } from '../../support/int-app'
import { platformAdminClient } from '../../support/platform-admin'

/*
 * la cadena de la plataforma viaja a la IA (`llm.chain` con las claves descifradas,
 * `base_url: null`, sin los eslabones apagados; `null` sin cadena), el consumo de cada INTENTO
 * suma a su proveedor/modelo en `ai_usage_daily` (en la transacción del turno) y el gasto se
 * calcula con `ai_model_prices` por día, semana, mes, año o rango, con filtros.
 */

let usage: AgentUsage = { tokens_in: 10, tokens_out: 5, model: 'fake' }
const ai = fakeAi(() => ({ usage }))
const http = fakeAiProvidersHttp()
let t: TestApp
let owner: ReturnType<typeof createSqlClient>
let platform: Client
let A: Awaited<ReturnType<typeof registerTenant>>
let today = ''

const chat = (message: string) =>
  A.client.post<AssistantTestChatResult>('/v1/assistant/test-chat', { message })
const lastRun = () => ai.runs[ai.runs.length - 1]
const getSpend = (qs: string) => platform.get<AiSpend>(`/platform/ai/spend?${qs}`)

beforeAll(async () => {
  t = await buildTestApp({ ai, fetch: http.fetch, env: { BETTER_AUTH_TRUSTED_ORIGINS: ORIGIN } })
  owner = createSqlClient(urls().owner, { max: 1 })
  await resetAiPlatform(t.su)
  platform = await platformAdminClient(t, owner)
  A = await registerTenant(t.app, 'Inmobiliaria IA consumo')
  today = localParts(t.clock.now(), 'America/Bogota').ymd
})

afterAll(async () => {
  await resetAiPlatform(t.su)
  await cleanupTestData(t.admin)
  await owner.end({ timeout: 5 })
  await t.close()
})

describe('contrato llm hacia la IA', () => {
  it('sin cadena guardada: llm = null (la IA usa sus variables de entorno)', async () => {
    expect((await chat('hola')).status).toBe(200)
    expect(lastRun()?.llm).toBeNull()
  })

  it('con cadena: eslabones en orden con la clave DESCIFRADA y base_url null', async () => {
    for (const p of ['deepseek', 'openai'] as const) {
      const r = await platform.put(`/platform/ai/providers/${p}/key`, { apiKey: FAKE_KEYS[p] })
      expect(r.status).toBe(200)
    }
    const saved = await platform.put('/platform/ai/routing', {
      chain: [
        { provider: 'deepseek', model: 'deepseek-flash' },
        { provider: 'openai', model: 'gpt-5-mini' },
      ],
    })
    expect(saved.status).toBe(200)
    await chat('busco apartamento')
    expect(lastRun()?.llm).toEqual({
      chain: [
        {
          provider: 'deepseek',
          model: 'deepseek-flash',
          api_key: FAKE_KEYS.deepseek,
          base_url: null,
        },
        { provider: 'openai', model: 'gpt-5-mini', api_key: FAKE_KEYS.openai, base_url: null },
      ],
    })
  })

  it('un proveedor apagado se salta en el turno', async () => {
    await platform.patch('/platform/ai/providers/openai', { enabled: false })
    await chat('otra pregunta')
    expect(lastRun()?.llm?.chain.map((l) => l.provider)).toEqual(['deepseek'])
    await platform.patch('/platform/ai/providers/openai', { enabled: true })
  })
})

describe('consumo diario por intento', () => {
  it('cada intento suma a su modelo; el turno cuenta en el que respondió (con respaldo)', async () => {
    usage = {
      tokens_in: 900,
      tokens_out: 40,
      tokens_cached: 200,
      model: 'gpt-5-mini',
      provider: 'openai',
      attempts: [
        {
          provider: 'deepseek',
          model: 'deepseek-flash',
          ok: false,
          error: 'server',
          tokens_in: 100,
        },
        {
          provider: 'openai',
          model: 'gpt-5-mini',
          ok: true,
          error: null,
          tokens_in: 800,
          tokens_out: 40,
          tokens_cached: 200,
        },
      ],
    }
    await t.su`delete from public.ai_usage_daily where tenant_id = ${A.tenantId}`
    expect((await chat('¿tienen casas?')).status).toBe(200)
    const rows = await t.su<
      { provider: string; model: string; turns: number; backup_turns: number; tokens_in: string }[]
    >`select provider, model, turns, backup_turns, tokens_in::text from public.ai_usage_daily
       where tenant_id = ${A.tenantId} and day = ${today}::date order by provider`
    expect(rows).toEqual([
      {
        provider: 'deepseek',
        model: 'deepseek-flash',
        turns: 0,
        backup_turns: 0,
        tokens_in: '100',
      },
      { provider: 'openai', model: 'gpt-5-mini', turns: 1, backup_turns: 1, tokens_in: '800' },
    ])
    // El reloj de prueba no avanza: se busca la fila del turno por su contenido.
    const turns = await t.su<{ provider: string; attempts: { ok: boolean; error: string }[] }[]>`
      select provider, attempts from public.ai_usage_turns
       where tenant_id = ${A.tenantId} and jsonb_array_length(attempts) > 0`
    expect(turns).toHaveLength(1)
    expect(turns[0]?.provider).toBe('openai')
    expect(turns[0]?.attempts.map((a) => [a.ok, a.error])).toEqual([
      [false, 'server'],
      [true, null],
    ])
  })

  it('el gasto del día sale de los precios: (fresca × entrada + caché × caché + salida × salida)', async () => {
    const res = await getSpend(`from=${today}&to=${today}&tenantId=${A.tenantId}`)
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    // deepseek-flash: 100 × 0,3 · gpt-5-mini: 600 × 0,25 + 200 × 0,025 + 40 × 2 (USD / 1M).
    expect(res.body.data.totals).toMatchObject({
      turns: 1,
      backupTurns: 1,
      tokensIn: 900,
      tokensCached: 200,
      costUsd: 0.000265,
      unpricedTokens: 0,
    })
    expect(res.body.data.byProvider.map((p) => p.provider)).toEqual(['openai', 'deepseek'])
    expect(res.body.data.byTenant).toEqual([
      expect.objectContaining({ tenantId: A.tenantId, tenantName: 'Inmobiliaria IA consumo' }),
    ])
    expect(res.body.data.series).toHaveLength(1)
  })
})

describe('gasto por período y filtros', () => {
  beforeAll(async () => {
    const rows = [
      ['2025-03-10', 'deepseek', 'deepseek-flash', 1_000_000, 0, 1],
      ['2025-03-16', 'deepseek', 'deepseek-flash', 1_000_000, 1_000_000, 2],
      ['2025-04-02', 'openai', 'gpt-5-mini', 2_000_000, 0, 1],
      ['2025-04-03', 'openai', 'modelo-sin-precio', 1_000, 500, 1],
    ] as const
    for (const [day, provider, model, tin, tout, turns] of rows) {
      await t.su`insert into public.ai_usage_daily
        (tenant_id, day, source, provider, model, turns, tokens_in, tokens_out)
        values (${A.tenantId}, ${day}::date, 'whatsapp', ${provider}, ${model}, ${turns}, ${tin}, ${tout})`
    }
  })

  it('por semana (desde el lunes): las dos filas de la misma semana se suman', async () => {
    const res = await getSpend(`from=2025-03-01&to=2025-04-30&bucket=week&tenantId=${A.tenantId}`)
    const week = res.body.data.series.find((s) => s.start === '2025-03-10')
    // 1M × 0,3 + (1M × 0,3 + 1M × 1,2) = 1,8 USD.
    expect(week).toMatchObject({ turns: 3, tokensIn: 2_000_000, costUsd: 1.8 })
    expect(res.body.data.series[0]?.start).toBe('2025-02-24')
    expect(
      res.body.data.series.every((s, i, a) => i === 0 || s.start > (a[i - 1]?.start ?? '')),
    ).toBe(true)
  })

  it('por mes y por año; un modelo sin precio no suma dinero pero se informa', async () => {
    const month = await getSpend(
      `from=2025-03-01&to=2025-04-30&bucket=month&tenantId=${A.tenantId}`,
    )
    expect(month.body.data.series.map((s) => [s.start, s.costUsd])).toEqual([
      ['2025-03-01', 1.8],
      ['2025-04-01', 0.5],
    ])
    expect(month.body.data.totals.unpricedTokens).toBe(1_500)
    expect(month.body.data.byModel.find((m) => m.model === 'modelo-sin-precio')?.priced).toBe(false)
    const year = await getSpend(`from=2025-01-01&to=2026-12-31&bucket=year&tenantId=${A.tenantId}`)
    expect(year.body.data.series.map((s) => s.start)).toEqual(['2025-01-01', '2026-01-01'])
    expect(year.body.data.series[0]?.costUsd).toBe(2.3)
  })

  it('consumo de UN modelo (lo que la consola muestra al elegirlo) y filtro por proveedor', async () => {
    const one = await getSpend(
      `from=2025-03-01&to=2025-04-30&provider=deepseek&model=deepseek-flash&tenantId=${A.tenantId}`,
    )
    expect(one.body.data.totals).toMatchObject({
      turns: 3,
      tokensIn: 2_000_000,
      tokensOut: 1_000_000,
      costUsd: 1.8,
    })
    expect(one.body.data.byModel.map((m) => m.model)).toEqual(['deepseek-flash'])
    const openai = await getSpend(
      `from=2025-03-01&to=2025-04-30&provider=openai&tenantId=${A.tenantId}`,
    )
    expect(openai.body.data.byProvider.map((p) => p.provider)).toEqual(['openai'])
  })

  it('rango inválido o demasiado largo para la vista diaria → 400', async () => {
    expect((await getSpend('from=2025-04-30&to=2025-03-01')).status).toBe(400)
    expect((await getSpend('from=2024-01-01&to=2025-12-31&bucket=day')).status).toBe(400)
    expect((await getSpend('from=2015-01-01&to=2025-12-31&bucket=year')).status).toBe(400)
  })
})
