import type {
  AiBalance,
  AiModelList,
  AiModelPrice,
  AiProviderCheck,
  AiProviderKeyResult,
  AiProviderStatus,
  AiRouting,
  ApiKeyCreated,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createSqlClient } from '../../../src/db/client'
import { buildTestApp, type TestApp } from '../../../src/integrations/testing'
import { GENERIC_NOT_FOUND } from '../../../src/middleware/error-handler'
import { providerAad } from '../../../src/modules/ai-providers/repo'
import { FAKE_KEYS, fakeAiProvidersHttp, resetAiPlatform } from '../../support/ai-providers-fakes'
import { urls } from '../../support/db/helpers'
import { type Client, cleanupTestData, ORIGIN, registerTenant } from '../../support/int-app'
import { platformAdminClient } from '../../support/platform-admin'
import { addMember } from '../users/team.test-helper'

/*
 * consola de IA de la plataforma (`/platform/ai/*`): claves (validadas en vivo,
 * cifradas de verdad en la base, NUNCA devueltas), modelos en vivo de los 4 proveedores con su
 * autenticación propia, saldo de DeepSeek y `unsupported` de los demás, cadena de respaldo
 * validada, precios y paridad de permisos (admin, asesor y solo lectura de una inmobiliaria y
 * una API key reciben el mismo 404 que una ruta inexistente).
 */

let t: TestApp
let owner: ReturnType<typeof createSqlClient>
let platform: Client
let tenantAdmin: Client
let agent: Client
let readOnly: Client
let apiKey = ''
const http = fakeAiProvidersHttp()

beforeAll(async () => {
  t = await buildTestApp({ fetch: http.fetch, env: { BETTER_AUTH_TRUSTED_ORIGINS: ORIGIN } })
  owner = createSqlClient(urls().owner, { max: 1 })
  await resetAiPlatform(t.su)
  platform = await platformAdminClient(t, owner)
  const tenant = await registerTenant(t.app, 'Inmobiliaria IA paridad')
  tenantAdmin = tenant.client
  const asIntApp = { ...t, storageRoot: '' }
  agent = (await addMember(asIntApp, tenant.client, 'agent')).client
  readOnly = (await addMember(asIntApp, tenant.client, 'read_only')).client
  const key = await tenant.client.post<ApiKeyCreated>('/v1/api-keys', {
    name: 'ia',
    scopes: ['write'],
  })
  apiKey = key.body.data.key
})

afterAll(async () => {
  await resetAiPlatform(t.su)
  await cleanupTestData(t.admin)
  await owner.end({ timeout: 5 })
  await t.close()
})

const status = async (provider: string) =>
  (await platform.get<AiProviderStatus[]>('/platform/ai/providers')).body.data.find(
    (p) => p.provider === provider,
  )

describe('claves de los proveedores', () => {
  it('los 4 proveedores aparecen sin clave', async () => {
    const res = await platform.get<AiProviderStatus[]>('/platform/ai/providers')
    expect(res.status).toBe(200)
    expect(res.body.data.map((p) => p.provider)).toEqual([
      'deepseek',
      'openai',
      'anthropic',
      'gemini',
    ])
    expect(res.body.data.every((p) => !p.hasKey && p.keyLast4 === null)).toBe(true)
    expect(res.body.data.find((p) => p.provider === 'deepseek')?.balanceSupported).toBe(true)
  })

  it('una clave que el proveedor rechaza no se guarda (400 sin el texto del proveedor)', async () => {
    const res = await platform.put('/platform/ai/providers/deepseek/key', {
      apiKey: 'sk-falsa-000000',
    })
    expect(res.status).toBe(400)
    expect(res.body.error.message).toMatch(/DeepSeek rechazó la clave/)
    expect(JSON.stringify(res.body)).not.toContain('sk-x')
    expect((await status('deepseek'))?.hasKey).toBe(false)
  })

  it('clave válida: se valida en vivo, se guarda CIFRADA y nunca vuelve', async () => {
    const res = await platform.put<AiProviderKeyResult>('/platform/ai/providers/deepseek/key', {
      apiKey: FAKE_KEYS.deepseek,
    })
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    expect(JSON.stringify(res.body)).not.toContain(FAKE_KEYS.deepseek)
    expect(res.body.data.provider).toMatchObject({ hasKey: true, keyLast4: 'AB12', enabled: true })
    expect(res.body.data.models.models.map((m) => m.id)).toEqual([
      'deepseek-flash',
      'deepseek-v4-pro',
    ])
    // El precio sembrado (migración 0332) acompaña al modelo.
    expect(res.body.data.models.models[0]?.price).toEqual({
      inputPerMTok: 0.3,
      cachedInputPerMTok: 0.006,
      outputPerMTok: 1.2,
    })
    const [row] = await t.su<{ enc: string }[]>`
      select api_key_encrypted as enc from public.ai_providers where provider = 'deepseek'`
    expect(row?.enc).toMatch(/^v1\./)
    expect(row?.enc).not.toContain(FAKE_KEYS.deepseek)
    expect(t.deps.cipher.decrypt(row?.enc ?? '', providerAad('deepseek'))).toBe(FAKE_KEYS.deepseek)
    // Copiada a otro proveedor no se descifra (AAD ligado al proveedor).
    expect(() => t.deps.cipher.decrypt(row?.enc ?? '', providerAad('openai'))).toThrow()
    const audit = await t.su<{ action: string; diff: unknown }[]>`
      select action, diff from public.audit_log
       where entity = 'ai_provider' and entity_id = 'deepseek' order by created_at desc limit 1`
    expect(audit[0]?.action).toBe('ai_provider.key_set')
    expect(JSON.stringify(audit[0]?.diff)).not.toContain(FAKE_KEYS.deepseek)
    const list = await platform.get('/platform/ai/providers')
    expect(JSON.stringify(list.body)).not.toContain(FAKE_KEYS.deepseek)
  })

  it('OpenAI (solo modelos de chat), Anthropic (paginado, x-api-key) y Gemini (cabecera, generateContent)', async () => {
    const oa = await platform.put<AiProviderKeyResult>('/platform/ai/providers/openai/key', {
      apiKey: FAKE_KEYS.openai,
    })
    expect(oa.body.data.models.models.map((m) => m.id)).toEqual(['gpt-4o-mini', 'gpt-5-mini'])
    const an = await platform.put<AiProviderKeyResult>('/platform/ai/providers/anthropic/key', {
      apiKey: FAKE_KEYS.anthropic,
    })
    expect(an.body.data.models.models.map((m) => m.label)).toEqual([
      'Claude Haiku 5.5',
      'Claude Opus 5.5',
      'Claude Sonnet 5.5',
    ])
    const ge = await platform.put<AiProviderKeyResult>('/platform/ai/providers/gemini/key', {
      apiKey: FAKE_KEYS.gemini,
    })
    // Solo texto: omni (Interactions API) y nano-banana (imagen) quedan fuera del listado.
    expect(ge.body.data.models.models.map((m) => m.id)).toEqual([
      'gemini-2.5-flash',
      'gemini-3.1-flash-lite',
      'gemini-3.8-flash',
    ])
    const flash25 = ge.body.data.models.models.find((m) => m.id === 'gemini-2.5-flash')
    expect(flash25).toMatchObject({
      available: false,
      reason: 'Google Gemini ya no lo ofrece a cuentas nuevas',
    })
    expect(ge.body.data.models.models.find((m) => m.id === 'gemini-3.8-flash')?.available).toBe(
      true,
    )
    // La llamada de prueba va por generateContent con la clave en la cabecera, nunca en la URL.
    const probe = http.calls.find((c) => c.method === 'POST' && c.url.includes('gemini-3.8-flash'))
    expect(probe?.url).toMatch(/\/models\/gemini-3\.8-flash:generateContent$/)
    expect(probe?.headers['x-goog-api-key']).toBe(FAKE_KEYS.gemini)
    expect(JSON.stringify(probe?.body)).toContain('"maxOutputTokens"')
    expect(JSON.stringify(ge.body)).not.toContain(FAKE_KEYS.gemini)
    // Ninguna clave viaja en la URL (Gemini la acepta como ?key=: aquí va en x-goog-api-key).
    for (const key of Object.values(FAKE_KEYS)) {
      expect(http.calls.some((c) => c.url.includes(key))).toBe(false)
    }
  })

  it('modelos en vivo con caché; ?refresh=true vuelve a consultar', async () => {
    const gets = () => http.calls.filter((c) => c.method === 'GET').length
    const before = gets()
    const cached = await platform.get<AiModelList>('/platform/ai/providers/deepseek/models')
    expect(cached.body.data.cached).toBe(true)
    expect(gets()).toBe(before)
    const fresh = await platform.get<AiModelList>(
      '/platform/ai/providers/deepseek/models?refresh=true',
    )
    expect(fresh.body.data.cached).toBe(false)
    expect(gets()).toBe(before + 1)
  })

  it('proveedor caído al refrescar: 502 propio y queda el último error', async () => {
    http.state.deepseekStatus = 503
    const res = await platform.get('/platform/ai/providers/deepseek/models?refresh=1')
    http.state.deepseekStatus = 200
    expect(res.status).toBe(502)
    expect(res.body.error.message).toBe('DeepSeek no respondió bien (error 503)')
    expect((await status('deepseek'))?.lastError).toBe('DeepSeek no respondió bien (error 503)')
  })
})

describe('verificación real de modelos ', () => {
  it('400 «solo Interactions API» → no disponible; plazo vencido → no se pudo verificar', async () => {
    http.state.probes['gemini-3.8-flash'] = {
      status: 400,
      body: { error: { message: 'Model only supports Interactions API' } },
    }
    http.state.probes['gemini-3.1-flash-lite'] = 'timeout'
    const res = await platform.get<AiModelList>('/platform/ai/providers/gemini/models?refresh=true')
    delete http.state.probes['gemini-3.8-flash']
    delete http.state.probes['gemini-3.1-flash-lite']
    const by = (id: string) => res.body.data.models.find((m) => m.id === id)
    expect(by('gemini-3.8-flash')).toMatchObject({ available: false })
    expect(by('gemini-3.8-flash')?.reason).toMatch(/Interactions/)
    expect(by('gemini-3.1-flash-lite')?.available).toBeUndefined()
    expect(by('gemini-3.1-flash-lite')?.reason).toMatch(/No se pudo verificar/)
  })

  it('guardar una cadena con un modelo que no responde → 400 con el motivo', async () => {
    const res = await platform.put('/platform/ai/routing', {
      chain: [{ provider: 'gemini', model: 'gemini-2.5-flash' }],
    })
    expect(res.status).toBe(400)
    expect(JSON.stringify(res.body.error.details)).toContain('ya no lo ofrece a cuentas nuevas')
    expect(JSON.stringify(res.body)).not.toContain(FAKE_KEYS.gemini)
    // Un modelo que sí responde se guarda y luego se vuelve a la cadena vacía.
    const ok = await platform.put('/platform/ai/routing', {
      chain: [{ provider: 'gemini', model: 'gemini-3.8-flash' }],
    })
    expect(ok.status).toBe(200)
    await platform.put('/platform/ai/routing', { chain: [] })
  })
})

describe('saldo en vivo', () => {
  it('DeepSeek: saldo real de /user/balance', async () => {
    http.state.balance = '7.50'
    const res = await platform.get<AiBalance>('/platform/ai/providers/deepseek/balance')
    expect(res.body.data).toMatchObject({
      supported: true,
      available: true,
      balances: [{ currency: 'USD', total: 7.5, granted: 0, toppedUp: 7.5 }],
    })
  })

  it('OpenAI, Anthropic y Gemini: unsupported con el motivo (no se finge)', async () => {
    for (const p of ['openai', 'anthropic', 'gemini']) {
      const res = await platform.get<AiBalance>(`/platform/ai/providers/${p}/balance`)
      expect(res.status).toBe(200)
      expect(res.body.data.supported).toBe(false)
      if (!res.body.data.supported) expect(res.body.data.reason.length).toBeGreaterThan(10)
    }
  })
})

describe('comprobar (Consola › IA)', () => {
  it('con la clave guardada llama de verdad al proveedor; caído = motivo y queda el error', async () => {
    const ok = await platform.post<AiProviderCheck>('/platform/ai/providers/deepseek/check', {})
    expect(ok.status).toBe(200)
    expect(ok.body.data).toMatchObject({ provider: 'deepseek', ok: true, error: null })
    expect(ok.body.data.modelsCount).toBeGreaterThan(0)
    http.state.deepseekStatus = 503
    const down = await platform.post<AiProviderCheck>('/platform/ai/providers/deepseek/check', {})
    http.state.deepseekStatus = 200
    expect(down.body.data).toMatchObject({ ok: false, error: 'server' })
  })

  it('sin clave guardada: no configurado (no inventa)', async () => {
    await platform.del('/platform/ai/providers/gemini/key')
    const res = await platform.post<AiProviderCheck>('/platform/ai/providers/gemini/check', {})
    expect(res.body.data).toMatchObject({ ok: false, error: 'not_configured', modelsCount: 0 })
  })
})

describe('cadena de respaldo', () => {
  it('sin cadena: la IA usa la configuración del servidor', async () => {
    const res = await platform.get<AiRouting>('/platform/ai/routing')
    expect(res.body.data).toMatchObject({ chain: [], source: 'environment' })
  })

  it('rechaza un modelo que el proveedor no ofrece y repetidos', async () => {
    const bad = await platform.put('/platform/ai/routing', {
      chain: [{ provider: 'deepseek', model: 'deepseek-inventado' }],
    })
    expect(bad.status).toBe(400)
    expect(JSON.stringify(bad.body.error.details)).toContain('no ofrece el modelo')
    const dup = await platform.put('/platform/ai/routing', {
      chain: [
        { provider: 'deepseek', model: 'deepseek-flash' },
        { provider: 'deepseek', model: 'deepseek-flash' },
      ],
    })
    expect(dup.status).toBe(400)
    const five = await platform.put('/platform/ai/routing', {
      chain: Array.from({ length: 5 }, (_, i) => ({ provider: 'openai', model: `gpt-${i}` })),
    })
    expect(five.status).toBe(400)
  })

  it('guarda principal + respaldos en orden y avisa si un proveedor está apagado', async () => {
    const res = await platform.put<AiRouting>('/platform/ai/routing', {
      chain: [
        { provider: 'deepseek', model: 'deepseek-flash' },
        { provider: 'openai', model: 'gpt-5-mini' },
        { provider: 'anthropic', model: 'claude-haiku-5-5' },
      ],
    })
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    expect(res.body.data.source).toBe('database')
    expect(res.body.data.chain.map((l) => l.model)).toEqual([
      'deepseek-flash',
      'gpt-5-mini',
      'claude-haiku-5-5',
    ])
    const off = await platform.patch<AiProviderStatus>('/platform/ai/providers/openai', {
      enabled: false,
    })
    expect(off.body.data).toMatchObject({ enabled: false, inChain: true })
    const routing = await platform.get<AiRouting>('/platform/ai/routing')
    expect(routing.body.data.warnings).toEqual(['OpenAI está apagado: gpt-5-mini se salta'])
    // Con el proveedor apagado no se puede guardar un eslabón suyo.
    const denied = await platform.put('/platform/ai/routing', {
      chain: [{ provider: 'openai', model: 'gpt-5-mini' }],
    })
    expect(denied.status).toBe(400)
    await platform.patch('/platform/ai/providers/openai', { enabled: true })
  })

  it('quitar la clave saca sus eslabones de la cadena', async () => {
    const res = await platform.del<AiProviderStatus>('/platform/ai/providers/anthropic/key')
    expect(res.body.data).toMatchObject({ hasKey: false, keyLast4: null, inChain: false })
    const routing = await platform.get<AiRouting>('/platform/ai/routing')
    expect(routing.body.data.chain.map((l) => l.provider)).toEqual(['deepseek', 'openai'])
    const noKey = await platform.put('/platform/ai/routing', {
      chain: [{ provider: 'anthropic', model: 'claude-haiku-5-5' }],
    })
    expect(noKey.status).toBe(400)
    expect(JSON.stringify(noKey.body.error.details)).toContain('no tiene clave')
  })

  it('no se puede cambiar la dirección del proveedor (SSRF): solo la oficial', async () => {
    for (const baseUrl of ['http://169.254.169.254/latest', 'https://api.deepseek.com.evil.co']) {
      const res = await platform.patch('/platform/ai/providers/deepseek', { baseUrl })
      expect(res.status).toBe(400)
    }
    expect((await status('deepseek'))?.baseUrl).toBe('https://api.deepseek.com')
    expect(
      http.calls.every((c) =>
        /^https:\/\/(api\.deepseek\.com|api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis\.com)\//.test(
          c.url,
        ),
      ),
    ).toBe(true)
  })
})

describe('precios', () => {
  it('lista los sembrados y el superadministrador edita uno (con auditoría)', async () => {
    const list = await platform.get<AiModelPrice[]>('/platform/ai/prices')
    expect(list.body.data.find((p) => p.model === 'deepseek-v4-pro')).toMatchObject({
      inputPerMTok: 1.32,
      outputPerMTok: 3.96,
      sourceUrl: 'https://api-docs.deepseek.com/quick_start/pricing',
    })
    const res = await platform.put<AiModelPrice>('/platform/ai/prices', {
      provider: 'openai',
      model: 'gpt-modelo-nuevo',
      inputPerMTok: 1.5,
      cachedInputPerMTok: null,
      outputPerMTok: 6,
      note: 'Precio de prueba',
    })
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    expect(res.body.data).toMatchObject({
      inputPerMTok: 1.5,
      outputPerMTok: 6,
      note: 'Precio de prueba',
    })
    const neg = await platform.put('/platform/ai/prices', {
      provider: 'openai',
      model: 'gpt-modelo-nuevo',
      inputPerMTok: -1,
      cachedInputPerMTok: null,
      outputPerMTok: 6,
    })
    expect(neg.status).toBe(400)
  })
})

describe('tasa USD → COP ', () => {
  it('sin tasa devuelve null; el superadministrador la fija (auditado) y se valida', async () => {
    expect((await platform.get('/platform/ai/fx-rate')).body.data).toBeNull()
    const bad = await platform.put('/platform/ai/fx-rate', { usdCop: 0, rateDate: '2026-12-06' })
    expect(bad.status).toBe(400)
    const res = await platform.put<{ usdCop: number; rateDate: string }>('/platform/ai/fx-rate', {
      usdCop: 4100.5,
      rateDate: '2026-12-06',
    })
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    expect(res.body.data).toMatchObject({ usdCop: 4100.5, rateDate: '2026-12-06' })
    const again = await platform.put('/platform/ai/fx-rate', {
      usdCop: 4200,
      rateDate: '2026-12-07',
    })
    expect(again.status).toBe(200)
    expect((await platform.get<{ usdCop: number }>('/platform/ai/fx-rate')).body.data.usdCop).toBe(
      4200,
    )
    const audit = await t.su<{ action: string }[]>`
      select action from public.audit_log where action = 'ai_fx_rate.updated'`
    expect(audit.length).toBeGreaterThanOrEqual(2)
  })
})

describe('paridad de permisos', () => {
  const routes: [string, string, unknown?][] = [
    ['GET', '/platform/ai/providers'],
    ['PUT', '/platform/ai/providers/deepseek/key', { apiKey: FAKE_KEYS.deepseek }],
    ['DELETE', '/platform/ai/providers/deepseek/key'],
    ['GET', '/platform/ai/providers/deepseek/balance'],
    ['POST', '/platform/ai/providers/deepseek/check', {}],
    ['GET', '/platform/ai/routing'],
    ['PUT', '/platform/ai/routing', { chain: [] }],
    ['GET', '/platform/ai/spend?from=2026-11-01&to=2026-11-28'],
    ['GET', '/platform/ai/fx-rate'],
    ['PUT', '/platform/ai/fx-rate', { usdCop: 1, rateDate: '2026-12-06' }],
  ]

  it('admin, asesor, solo lectura y API key → el mismo 404 que una ruta inexistente', async () => {
    const actors: [string, Client, Record<string, string>][] = [
      ['admin', tenantAdmin, {}],
      ['agent', agent, {}],
      ['read_only', readOnly, {}],
      ['api_key', tenantAdmin, { Authorization: `Bearer ${apiKey}` }],
    ]
    const missing = await tenantAdmin.get('/platform/ai/no-existe')
    expect(missing.status).toBe(404)
    const failures: string[] = []
    for (const [label, client, headers] of actors) {
      for (const [method, path, json] of routes) {
        const r = await client.call(method, path, { json, headers })
        if (r.status !== 404 || JSON.stringify(r.body) !== JSON.stringify(GENERIC_NOT_FOUND)) {
          failures.push(`${label} ${method} ${path} → ${r.status}`)
        }
      }
    }
    expect(failures).toEqual([])
    // Nada cambió: la clave de DeepSeek sigue guardada.
    expect((await status('deepseek'))?.hasKey).toBe(true)
  })
})
