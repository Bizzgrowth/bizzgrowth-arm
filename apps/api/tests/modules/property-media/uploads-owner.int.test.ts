import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createMemoryQueue } from '../../../src/integrations/runtime'
import {
  buildIntApp,
  type Client,
  cleanupTestData,
  type IntApp,
  registerTenant,
} from '../../support/int-app'
import { addMember } from '../users/team.test-helper'

/*
 * SEC-39: una subida reanudable (tus) es de QUIEN la creó, no de todo el tenant. Otro usuario
 * de la misma inmobiliaria no la ve (HEAD), no la continúa (PATCH) ni la registra (complete):
 * el mismo 404 que una subida inexistente.
 */

let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let other: Client

const tus = { 'Tus-Resumable': '1.0.0' }
const b64 = (s: string) => Buffer.from(s).toString('base64')
// Firma PNG + relleno: suficiente para crear y completar la subida.
const PNG = Uint8Array.from([
  0x89,
  0x50,
  0x4e,
  0x47,
  0x0d,
  0x0a,
  0x1a,
  0x0a,
  ...new Array(42).fill(0),
])

beforeAll(async () => {
  t = await buildIntApp()
  t.deps.integrations.queue = createMemoryQueue({ autoRun: false })
  A = await registerTenant(t.app)
  other = (await addMember(t, A.client, 'agent', 'Otra Agente')).client
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('SEC-39: subidas tus aisladas por usuario', () => {
  it('otro usuario del mismo tenant recibe 404 en HEAD, PATCH y complete', async () => {
    const created = await A.client.call('POST', '/v1/properties/media/uploads', {
      headers: {
        ...tus,
        'Upload-Length': String(PNG.length),
        'Upload-Metadata': `filename ${b64('a.png')},filetype ${b64('image/png')}`,
      },
    })
    expect(created.status).toBe(201)
    const id = (created.headers.get('location') ?? '').split('/').pop() as string
    const ghost = 'f'.repeat(32)
    const patch = (c: Client, uploadId: string) =>
      c.call('PATCH', `/v1/properties/media/uploads/${uploadId}`, {
        headers: {
          ...tus,
          'Upload-Offset': '0',
          'Content-Type': 'application/offset+octet-stream',
        },
        raw: PNG,
      })

    // Antes de SEC-39 la otra agente veía el progreso (200) y podía escribir la parte.
    const head = await other.call('HEAD', `/v1/properties/media/uploads/${id}`, { headers: tus })
    const headGhost = await other.call('HEAD', `/v1/properties/media/uploads/${ghost}`, {
      headers: tus,
    })
    expect(head.status).toBe(404)
    expect(head.status).toBe(headGhost.status)
    expect((await patch(other, id)).status).toBe(404)

    // La dueña sí continúa; aun completa, la otra no puede registrarla.
    expect((await patch(A.client, id)).status).toBe(204)
    const stolen = await other.post('/v1/properties/media/complete', { uploadId: id })
    const missing = await other.post('/v1/properties/media/complete', { uploadId: ghost })
    expect(stolen.status).toBe(404)
    expect(stolen.body).toEqual(missing.body)
    expect((await A.client.post('/v1/properties/media/complete', { uploadId: id })).status).toBe(
      201,
    )
  })
})
