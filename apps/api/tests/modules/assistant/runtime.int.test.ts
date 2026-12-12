import type { AssistantState } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  assistantConfigCache,
  getPublishedAssistantConfig,
} from '../../../src/modules/assistant/runtime'
import { buildIntApp, cleanupTestData, type IntApp, registerTenant } from '../../support/int-app'

/*
 * `getPublishedAssistantConfig(data, tenantId)` (contrato para el paquete B): lee la
 * versión PUBLICADA con el rol del bot en cada llamada, cachea por id de versión (inmutable) y
 * publicar se ve en la SIGUIENTE llamada sin invalidar nada. Sin versión: valores por defecto +
 * configuración anterior, sin escribir.
 */

let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let C: Awaited<ReturnType<typeof registerTenant>>

beforeAll(async () => {
  t = await buildIntApp()
  A = await registerTenant(t.app, 'Runtime Andes')
  C = await registerTenant(t.app, 'Runtime Sin Visita')
  // Columna anterior (ya no editable por PATCH /v1/tenant: D).
  await t.admin`update public.tenants set bot_prompt = 'Instrucciones de antes'
    where id = ${C.tenantId}`
}, 120_000)

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(() => assistantConfigCache.clear())

describe('getPublishedAssistantConfig', () => {
  it('sin versión publicada: valores por defecto + configuración anterior, sin escribir', async () => {
    const r = await getPublishedAssistantConfig(t.deps.data, C.tenantId)
    expect(r.source).toBe('default')
    expect(r.version).toBeNull()
    expect(r.config.nodes.rules.extra_instructions).toBe('Instrucciones de antes')
    const [n] = await t.su<{ n: number }[]>`
      select count(*)::int as n from public.assistant_configs where tenant_id = ${C.tenantId}`
    expect(n?.n).toBe(0)
    expect(assistantConfigCache.size()).toBe(0)
  })

  it('lee la publicada, la cachea por id y publicar se ve en la siguiente llamada', async () => {
    const seeded = (await A.client.get<AssistantState>('/v1/assistant')).body.data
    const first = await getPublishedAssistantConfig(t.deps.data, A.tenantId)
    expect(first.source).toBe('published')
    expect(first.version).toMatchObject({ id: seeded.published?.id, number: 1, schemaVersion: 0 })
    expect(assistantConfigCache.has(seeded.published?.id ?? '')).toBe(true)
    // Segunda lectura: mismo objeto (caché), congelado.
    const second = await getPublishedAssistantConfig(t.deps.data, A.tenantId)
    expect(second).toBe(first)
    expect(Object.isFrozen(second.config.nodes.search)).toBe(true)

    // Un borrador sin publicar NO cambia lo que lee el bot.
    await A.client.patch('/v1/assistant/draft/nodes/search', {
      expectedRevision: 0,
      values: { max_properties: 2 },
    })
    expect(
      (await getPublishedAssistantConfig(t.deps.data, A.tenantId)).config.nodes.search
        .max_properties,
    ).toBe(3)

    const pub = await A.client.post<AssistantState>('/v1/assistant/publish', {
      expectedRevision: 1,
      note: 'Dos propiedades por respuesta',
    })
    expect(pub.status).toBe(200)
    const after = await getPublishedAssistantConfig(t.deps.data, A.tenantId)
    expect(after.version).toMatchObject({ id: pub.body.data.published?.id, number: 2 })
    expect(after.config.nodes.search.max_properties).toBe(2)
  })

  it('la caché nunca cruza inmobiliarias: cada una lee su propia versión', async () => {
    await C.client.get('/v1/assistant')
    const a = await getPublishedAssistantConfig(t.deps.data, A.tenantId)
    const c = await getPublishedAssistantConfig(t.deps.data, C.tenantId)
    expect(a.version?.id).not.toBe(c.version?.id)
    expect(c.config.nodes.rules.extra_instructions).toBe('Instrucciones de antes')
    expect(a.config.nodes.rules.extra_instructions).toBe('')
  })
})
