import type { DataImport } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AiClient } from '../../../src/integrations/ai/client'
import { JOB_NAMES } from '../../../src/integrations/runtime'
import { buildTestApp, fakeAi, type TestApp } from '../../../src/integrations/testing'
import { dispatchOutbox } from '../../../src/jobs/outbox'
import { runImport } from '../../../src/modules/imports/job'
import { type Client, cleanupTestData, registerTenant } from '../../support/int-app'
import { confirm, csvFile, preview, uploadOk } from './imports.test-helper'

/*
 * lote grande: 5.000 propiedades y 5.000 leads en un tiempo razonable, por lotes de 500,
 * con UN evento de outbox por lote y la revisión con IA ESCALONADA (no 5.000 trabajos a la vez).
 * Imprime los tiempos medidos.
 */

const N = 5000
let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let admin: Client

beforeAll(async () => {
  const ai = fakeAi()
  const client = ai.ai as AiClient & { moderateListing?: AiClient['moderateListing'] }
  client.moderateListing = async () => ({ verdict: 'ok', reasons: [], categories: [] })
  t = await buildTestApp({ ai, constants: { MODERATION_AI_TEXT: true } })
  A = await registerTenant(t.app)
  admin = A.client
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

async function timed<T>(label: string, fn: () => Promise<T>): Promise<T> {
  const start = performance.now()
  const out = await fn()
  console.info(`[escala] ${label}: ${Math.round(performance.now() - start)} ms`)
  return out
}

describe(`lote grande (${N} filas)`, () => {
  it(`${N} propiedades: subir, vista previa y procesar por lotes`, async () => {
    const rows = [
      ['Título', 'Tipo', 'Precio', 'Ciudad', 'Departamento', 'Dirección', 'Habitaciones'],
    ]
    for (let i = 0; i < N; i++) {
      rows.push([
        `Apartamento número ${i}`,
        'Apartamento',
        `${300 + (i % 50)}.000.000`,
        'Medellín',
        'Antioquia',
        `Cl ${i} # 10-20`,
        String(1 + (i % 4)),
      ])
    }
    const imp = await timed('subir 5.000 propiedades', () =>
      uploadOk(admin, 'properties', csvFile(rows)),
    )
    const p = await timed('vista previa 5.000 propiedades', () => preview(admin, imp))
    expect(p.body.data.validRows).toBe(N)
    expect((await confirm(admin, imp)).status).toBe(202)
    const result = await timed('procesar 5.000 propiedades', () =>
      runImport(t.deps, { tenantId: A.tenantId, importId: imp.id }),
    )
    expect(result).toBe('completed')
    const done = (await admin.get<DataImport>(`/v1/imports/${imp.id}`)).body.data
    expect(done.result).toEqual({ created: N, updated: 0, skipped: 0, rejected: 0 })
    const events = await t.admin<{ type: string; n: number }[]>`
      select type, count(*)::int as n from public.outbox_events
      where tenant_id = ${A.tenantId} group by type order by type`
    // 10 lotes → 10 eventos agrupados (+ el de la solicitud); ninguno por propiedad.
    expect(events).toEqual([
      { type: 'import.batch_committed', n: N / 500 },
      { type: 'import.requested', n: 1 },
    ])
    // Revisión con IA: una por propiedad pero escalonada (5 cada 2 s), no todas a la vez.
    t.clock.set(new Date(Date.now() + 1000))
    await timed('despachar los eventos agrupados', () => dispatchOutbox(t.deps, { limit: 100 }))
    const ai = t.queue.pending.filter((j) => j.name === JOB_NAMES.moderationText)
    expect(ai).toHaveLength(N)
    const delays = ai.map((j) => j.opts.startAfterSeconds ?? 0)
    expect(Math.min(...delays)).toBe(3)
    expect(Math.max(...delays)).toBe(3 + ((N - 1 - ((N - 1) % 5)) / 5) * 2)
    expect(delays.filter((d) => d === 3)).toHaveLength(5)
    t.queue.clear()
  })

  it(`${N} leads con su evidencia, en un tiempo razonable`, async () => {
    const rows = [['Nombre', 'Celular', 'Correo']]
    for (let i = 0; i < N; i++) {
      rows.push([
        `Cliente ${i}`,
        `31${String(10_000_000 + i).padStart(8, '0')}`,
        `cliente${i}@correo.co`,
      ])
    }
    const imp = await uploadOk(admin, 'leads', csvFile(rows))
    expect((await confirm(admin, imp, { dataAuthorization: true })).status).toBe(202)
    const start = performance.now()
    expect(await runImport(t.deps, { tenantId: A.tenantId, importId: imp.id })).toBe('completed')
    const ms = performance.now() - start
    console.info(`[escala] procesar 5.000 leads: ${Math.round(ms)} ms`)
    expect(ms).toBeLessThan(60_000)
    const [counts] = await t.admin<{ leads: number; evidence: number }[]>`
      select (select count(*)::int from public.leads where tenant_id = ${A.tenantId}) as leads,
             (select count(*)::int from public.consent_records
               where tenant_id = ${A.tenantId} and channel = 'import') as evidence`
    expect(counts).toEqual({ leads: N, evidence: N })
  })
})
