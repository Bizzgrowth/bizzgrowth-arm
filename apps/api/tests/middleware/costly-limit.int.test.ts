import type { LeadDetail } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { COSTLY_LIMITS } from '../../src/middleware/costly-limit'
import { addMember } from '../modules/users/team.test-helper'
import { buildIntApp, cleanupTestData, type IntApp, registerTenant, uniq } from '../support/int-app'

/*
 * SEC-48: las operaciones costosas tienen límite propio por usuario y por inmobiliaria,
 * además del general de /v1. Antes, un administrador (o una sesión robada) podía exportar los
 * datos completos de un titular, pulsar "Publicar todo" o recalcular el dashboard sin más tope que
 * 600 peticiones por minuto de la inmobiliaria.
 */

let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>

beforeAll(async () => {
  t = await buildIntApp(
    { RATE_LIMIT_ENABLED: 'true' },
    {
      constants: {
        RATE_LIMIT_MAX: 100_000,
        RATE_LIMIT_TENANT_MAX: 100_000,
        RATE_LIMIT_AUTH_MAX: 1000,
      },
    },
  )
  A = await registerTenant(t.app, `Costosas A ${uniq()}`)
  B = await registerTenant(t.app, `Costosas B ${uniq()}`)
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('límites de operaciones costosas (SEC-48)', () => {
  it('exportar los datos de un titular: tope por usuario', async () => {
    const created = await A.client.post<LeadDetail>('/v1/leads', {
      phone: `+5730088${String(Date.now()).slice(-5)}`,
      name: 'Titular límite',
      dataAuthorization: true,
    })
    expect(created.status).toBe(201)
    const id = created.body.data.id
    const max = COSTLY_LIMITS.leadExport.perActor.capacity
    for (let i = 0; i < max; i++) {
      expect((await A.client.get(`/v1/leads/${id}/export`)).status).toBe(200)
    }
    const blocked = await A.client.get(`/v1/leads/${id}/export`)
    expect(blocked.status).toBe(429)
    expect(blocked.body).toMatchObject({ success: false, error: { code: 'RATE_LIMITED' } })
    // Otra inmobiliaria no comparte el cupo (su propio lead inexistente → 404, no 429).
    const other = await B.client.get(`/v1/leads/${id}/export`)
    expect(other.status).toBe(404)
  })

  it('"Publicar todo": tope por inmobiliaria aunque lo pidan usuarios distintos', async () => {
    const admin2 = (await addMember(t, A.client, 'admin')).client
    const perTenant = COSTLY_LIMITS.externalPublishAll.perTenant.capacity
    const perActor = COSTLY_LIMITS.externalPublishAll.perActor.capacity
    const statuses: number[] = []
    for (let i = 0; i < perActor; i++) {
      statuses.push((await A.client.post('/v1/integrations/wasi/sync', {})).status)
    }
    statuses.push((await A.client.post('/v1/integrations/wasi/sync', {})).status)
    for (let i = 0; i < perTenant - perActor; i++) {
      statuses.push((await admin2.post('/v1/integrations/wasi/sync', {})).status)
    }
    statuses.push((await admin2.post('/v1/integrations/wasi/sync', {})).status)
    // Sin Wasi configurado responde 409, pero cada intento cuenta; el 4.º del mismo usuario y el
    // que pasa el tope de la inmobiliaria → 429.
    expect(statuses.slice(0, perActor).every((s) => s === 409)).toBe(true)
    expect(statuses[perActor]).toBe(429)
    expect(statuses.slice(perActor + 1, -1).every((s) => s === 409)).toBe(true)
    expect(statuses.at(-1)).toBe(429)
  })

  it('las estadísticas del dashboard tienen tope por usuario', async () => {
    // La cubeta se recarga mientras corre la prueba (30 por minuto = 0,5 por segundo): con la
    // máquina cargada cada petición tarda ~300 ms y la 31.ª ya tenía ficha nueva (prueba
    // roja por tiempo, no por el límite). Se cuenta hasta el primer 429 y se acepta la recarga.
    const { capacity, windowSeconds } = COSTLY_LIMITS.dashboardStats.perActor
    const started = Date.now()
    let allowed = 0
    let blocked = false
    for (let i = 0; i < capacity * 2 && !blocked; i++) {
      const status = (await B.client.get('/v1/dashboard/stats')).status
      if (status === 429) blocked = true
      else {
        expect(status).toBe(200)
        allowed++
      }
    }
    const refilled = ((Date.now() - started) / 1000) * (capacity / windowSeconds)
    expect(blocked).toBe(true)
    expect(allowed).toBeGreaterThanOrEqual(capacity)
    expect(allowed).toBeLessThanOrEqual(capacity + Math.ceil(refilled))
  })
})
