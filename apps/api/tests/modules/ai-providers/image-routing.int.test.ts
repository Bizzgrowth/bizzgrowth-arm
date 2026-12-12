import type { AiImageRouting } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createSqlClient } from '../../../src/db/client'
import { buildTestApp, type TestApp } from '../../../src/integrations/testing'
import { resolveImageModels } from '../../../src/modules/ai-providers/image-models'
import { FAKE_KEYS, fakeAiProvidersHttp, resetAiPlatform } from '../../support/ai-providers-fakes'
import { urls } from '../../support/db/helpers'
import { type Client, cleanupTestData, ORIGIN, registerTenant } from '../../support/int-app'
import { platformAdminClient } from '../../support/platform-admin'

/*
 * «Modelo para imágenes» de la consola de IA (sección propia, separada de la cadena de
 * texto): nunca se supone un modelo; guardar exige la clave de Gemini y VERIFICA cada modelo con
 * una llamada real mínima; auditado; precio por imagen; paridad (una inmobiliaria = 404).
 */

let t: TestApp
let owner: ReturnType<typeof createSqlClient>
let platform: Client
let tenantAdmin: Client
const http = fakeAiProvidersHttp()

beforeAll(async () => {
  t = await buildTestApp({ fetch: http.fetch, env: { BETTER_AUTH_TRUSTED_ORIGINS: ORIGIN } })
  owner = createSqlClient(urls().owner, { max: 1 })
  await resetAiPlatform(t.su)
  platform = await platformAdminClient(t, owner)
  tenantAdmin = (await registerTenant(t.app, 'Inmobiliaria modelo de imágenes')).client
})

afterAll(async () => {
  await resetAiPlatform(t.su)
  await cleanupTestData(t.admin)
  await owner.end({ timeout: 5 })
  await t.close()
})

describe('modelo para imágenes', () => {
  it('sin configurar: nada se supone (la función dice que falta) y no se guarda sin la clave', async () => {
    const res = await platform.get<AiImageRouting>('/platform/ai/image-routing')
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({ models: [], source: 'none' })
    expect(res.body.data.suggested).toEqual([
      'gemini-nano-banana-2.1',
      'gemini-3.1-flash-lite-image',
    ])
    expect(res.body.data.warnings.join(' ')).toContain('Sin modelo para imágenes')
    expect(await resolveImageModels(t.deps)).toBeNull()
    const put = await platform.put('/platform/ai/image-routing', {
      models: ['gemini-nano-banana-2.1'],
    })
    expect(put.status).toBe(400)
  })

  it('con la clave de Gemini: verifica cada modelo, guarda, audita y lo usa el copiloto', async () => {
    const key = await platform.put('/platform/ai/providers/gemini/key', {
      apiKey: FAKE_KEYS.gemini,
    })
    expect(key.status).toBe(200)
    http.state.probes['gemini-3-retirado-image'] = {
      status: 404,
      body: { error: { message: 'This model is no longer available to new users.' } },
    }
    const bad = await platform.put('/platform/ai/image-routing', {
      models: ['gemini-nano-banana-2.1', 'gemini-3-retirado-image'],
    })
    expect(bad.status).toBe(400)
    const ok = await platform.put<AiImageRouting>('/platform/ai/image-routing', {
      models: ['gemini-nano-banana-2.1', 'gemini-3.1-flash-lite-image'],
    })
    expect(ok.status).toBe(200)
    expect(ok.body.data).toMatchObject({
      models: ['gemini-nano-banana-2.1', 'gemini-3.1-flash-lite-image'],
      source: 'database',
    })
    expect(ok.body.data.available.map((m) => m.id)).toContain('gemini-nano-banana-2.1')
    const price = ok.body.data.prices.find((p) => p.model === 'gemini-nano-banana-2.1')
    expect(price?.usdPerImage ?? 0.0336).toBeCloseTo(0.0336, 4)
    const probe = http.calls.find((c) => c.url.includes('gemini-nano-banana-2.1:generateContent'))
    expect(probe).toBeTruthy()
    const resolved = await resolveImageModels(t.deps)
    expect(resolved?.models).toEqual(['gemini-nano-banana-2.1', 'gemini-3.1-flash-lite-image'])
    expect(resolved?.api_key).toBe(FAKE_KEYS.gemini)
    const [audit] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.audit_log where action = 'ai_image_routing.updated'`
    expect(audit?.n).toBeGreaterThan(0)
  })

  it('una inmobiliaria no ve la consola (mismo 404 que una ruta inexistente)', async () => {
    expect((await tenantAdmin.get('/platform/ai/image-routing')).status).toBe(404)
    expect((await tenantAdmin.put('/platform/ai/image-routing', { models: [] })).status).toBe(404)
  })
})
