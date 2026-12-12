import { randomUUID } from 'node:crypto'
import type {
  ApiKeyCreated,
  AssistantState,
  AssistantVersionDetail,
  AssistantVersionSummary,
  Paginated,
  Tenant,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { GENERIC_NOT_FOUND } from '../../../src/middleware/error-handler'
import {
  buildIntApp,
  type Client,
  cleanupTestData,
  type IntApp,
  ORIGIN,
  registerTenant,
} from '../../support/int-app'
import { addMember } from '../users/team.test-helper'

/*
 * API del asistente configurable con 2 inmobiliarias: permisos (solo admin; asesor, solo
 * lectura y API keys → 404 idéntico al de una ruta inexistente), siembra de la v1 en la primera
 * visita, borrador con control de revisión (409), publicar con nota, versiones, volver atrás
 * (nueva versión), descartar, auditoría sin contenido, aislamiento y `GET /v1/tenant` sin las
 * instrucciones para el asesor.
 */

let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let agent: Client
let reader: Client
const keys: { read?: string; write?: string } = {}

const ROUTES: [string, string][] = [
  ['GET', '/v1/assistant'],
  ['PUT', '/v1/assistant/draft'],
  ['PATCH', '/v1/assistant/draft/nodes/search'],
  ['POST', '/v1/assistant/draft/discard'],
  ['POST', '/v1/assistant/publish'],
  ['GET', '/v1/assistant/versions'],
  ['GET', `/v1/assistant/versions/${randomUUID()}`],
  ['POST', `/v1/assistant/versions/${randomUUID()}/restore`],
  ['POST', '/v1/assistant/test-chat'],
  ['POST', '/v1/assistant/test-chat/reset'],
  ['POST', '/v1/assistant/knowledge/search-test'],
  ['GET', '/v1/assistant/usage'],
  ['POST', '/v1/tenant/bot-prompt/generate'],
]

async function withKey(key: string, method: string, path: string) {
  const res = await t.app.request(path, {
    method,
    headers: { Origin: ORIGIN, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: method === 'GET' ? undefined : '{}',
  })
  return { status: res.status, body: await res.json() }
}

const state = async (c: Client) => {
  const res = await c.get<AssistantState>('/v1/assistant')
  expect(res.status).toBe(200)
  return res.body.data
}

beforeAll(async () => {
  t = await buildIntApp()
  A = await registerTenant(t.app, 'Asistente Andes')
  B = await registerTenant(t.app, 'Asistente Brisas')
  agent = (await addMember(t, A.client, 'agent')).client
  reader = (await addMember(t, A.client, 'read_only')).client
  for (const scope of ['read', 'write'] as const) {
    const res = await A.client.post<ApiKeyCreated>('/v1/api-keys', { name: scope, scopes: [scope] })
    keys[scope] = res.body.data.key
  }
  // Configuración anterior (columnas de `tenants`, ya no editables por PATCH /v1/tenant): se
  // vuelven la v1 en la primera visita al módulo.
  await t.admin`update public.tenants
    set bot_prompt = 'Somos Andes. Atiende con calidez.',
        settings = settings || '{"bot_greeting": "Hola, soy el asistente de Andes"}'::jsonb
    where id = ${A.tenantId}`
}, 120_000)

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('permisos: ruta × rol', () => {
  it('asesor, solo lectura y API keys reciben el 404 genérico (igual que una ruta inexistente)', async () => {
    const missing = await agent.get('/v1/asistente-que-no-existe')
    expect(missing.status).toBe(404)
    for (const [method, path] of ROUTES) {
      for (const [who, c] of [
        ['agent', agent],
        ['read_only', reader],
      ] as const) {
        const res = await c.call(method, path, method === 'GET' ? {} : { json: {} })
        expect([who, method, path, res.status]).toEqual([who, method, path, 404])
        expect(res.body).toEqual(GENERIC_NOT_FOUND)
      }
      for (const key of [keys.read, keys.write]) {
        const res = await withKey(key ?? '', method, path)
        expect([method, path, res.status]).toEqual([method, path, 404])
        expect(res.body).toEqual(GENERIC_NOT_FOUND)
      }
    }
  })

  it('el admin entra (200); las rutas de prueba validan su cuerpo (paquete B)', async () => {
    expect((await A.client.get('/v1/assistant')).status).toBe(200)
    expect((await A.client.post('/v1/assistant/test-chat', { message: '' })).status).toBe(400)
  })
})

describe('siembra y borrador', () => {
  it('la primera visita crea la v1 publicada desde la configuración anterior', async () => {
    const s = await state(A.client)
    expect(s.published).toMatchObject({
      number: 1,
      source: 'seed',
      isPublished: true,
      createdBy: null,
    })
    expect(s.draft.nodes.rules.extra_instructions).toBe('Somos Andes. Atiende con calidez.')
    expect(s.draft.nodes.welcome.greeting_guide).toBe('Hola, soy el asistente de Andes')
    expect(s.draftRevision).toBe(0)
    expect(s.changedNodes).toEqual([])
    // Volver a entrar no siembra otra vez.
    const again = await state(A.client)
    expect(again.published?.id).toBe(s.published?.id)
    const [n] = await t.su<{ n: number }[]>`
      select count(*)::int as n from public.assistant_config_versions where tenant_id = ${A.tenantId}`
    expect(n?.n).toBe(1)
  })

  it('guardar un nodo sube la revisión; con una revisión vieja → 409 DRAFT_CONFLICT', async () => {
    const ok = await A.client.patch<AssistantState>('/v1/assistant/draft/nodes/scheduling', {
      expectedRevision: 0,
      values: { duration_minutes: 45 },
    })
    expect(ok.status).toBe(200)
    expect(ok.body.data.draftRevision).toBe(1)
    expect(ok.body.data.draft.nodes.scheduling.duration_minutes).toBe(45)
    expect(ok.body.data.draft.nodes.scheduling.buffer_minutes).toBe(15)
    expect(ok.body.data.changedNodes).toEqual(['scheduling'])
    expect(ok.body.data.draftUpdatedBy?.fullName).toBe('Admin Prueba')

    const stale = await A.client.patch('/v1/assistant/draft/nodes/search', {
      expectedRevision: 0,
      values: { max_properties: 2 },
    })
    expect(stale.status).toBe(409)
    expect(stale.body.error.code).toBe('CONFLICT')
    expect(stale.body.error.details).toEqual({ reason: 'DRAFT_CONFLICT', currentRevision: 1 })
  })

  it('valida límites, campos y nodos obligatorios con la ruta del error', async () => {
    const cases: [string, unknown, string][] = [
      ['search', { max_properties: 9 }, 'values.max_properties'],
      ['search', { inventado: true }, 'values.inventado'],
      ['memory', { enabled: false }, 'values.enabled'],
      ['scheduling', { horizon_days: 1 }, 'nodes.scheduling.late_cancel_hours'],
    ]
    for (const [node, values, path] of cases) {
      const res = await A.client.patch(`/v1/assistant/draft/nodes/${node}`, {
        expectedRevision: 1,
        values,
      })
      expect(res.status, path).toBe(400)
      const details = res.body.error.details as { path: (string | number)[] }[]
      expect(
        details.map((d) => d.path.join('.')),
        path,
      ).toContain(path)
    }
    expect(
      (
        await A.client.patch('/v1/assistant/draft/nodes/inexistente', {
          expectedRevision: 1,
          values: {},
        })
      ).status,
    ).toBe(400)
    const put = await A.client.call('PUT', '/v1/assistant/draft', {
      json: { expectedRevision: 1, config: { nodes: { style: { creativity: 9 } } } },
    })
    expect(put.status).toBe(400)
    expect((await state(A.client)).draftRevision).toBe(1)
  })
})

describe('publicar, versiones y volver atrás', () => {
  let v1: string
  let v2: string

  it('publicar exige nota; crea la v2 y mueve el puntero', async () => {
    expect((await A.client.post('/v1/assistant/publish', { expectedRevision: 1 })).status).toBe(400)
    const res = await A.client.post<AssistantState>('/v1/assistant/publish', {
      expectedRevision: 1,
      note: 'Visitas de 45 minutos',
    })
    expect(res.status).toBe(200)
    const s = res.body.data
    expect(s.published).toMatchObject({
      number: 2,
      source: 'publish',
      note: 'Visitas de 45 minutos',
    })
    expect(s.published?.createdBy?.fullName).toBe('Admin Prueba')
    expect(s.changedNodes).toEqual([])
    expect(s.draftRevision).toBe(2)
    v2 = s.published?.id ?? ''
    // Sin cambios no se publica otra versión igual.
    const same = await A.client.post('/v1/assistant/publish', {
      expectedRevision: 2,
      note: 'Otra vez',
    })
    expect(same.status).toBe(409)
    expect(same.body.error.code).toBe('INVALID_STATE')
  })

  it('lista las versiones (más nueva primero) y muestra el diff contra la anterior', async () => {
    const list = await A.client.get<Paginated<AssistantVersionSummary>>('/v1/assistant/versions')
    expect(list.body.data.items.map((v) => [v.number, v.isPublished])).toEqual([
      [2, true],
      [1, false],
    ])
    v1 = list.body.data.items[1]?.id ?? ''
    const detail = await A.client.get<AssistantVersionDetail>(`/v1/assistant/versions/${v2}`)
    expect(detail.status).toBe(200)
    expect(detail.body.data.against?.number).toBe(1)
    expect(detail.body.data.diff).toEqual([
      expect.objectContaining({ path: 'nodes.scheduling.duration_minutes', before: 60, after: 45 }),
    ])
    const back = await A.client.get<AssistantVersionDetail>(
      `/v1/assistant/versions/${v1}?against=${v2}`,
    )
    expect(back.body.data.diff[0]).toMatchObject({ before: 45, after: 60 })
    expect(
      (await A.client.get(`/v1/assistant/versions/${v1}?against=${randomUUID()}`)).status,
    ).toBe(404)
  })

  it('volver a la v1 crea la v3 (copia) y deja el borrador igual; no se "restaura" la publicada', async () => {
    const res = await A.client.post<AssistantState>(`/v1/assistant/versions/${v1}/restore`, {
      expectedRevision: 2,
      note: 'Volvemos a 60 minutos',
    })
    expect(res.status).toBe(200)
    expect(res.body.data.published).toMatchObject({
      number: 3,
      source: 'restore',
      restoredFromNumber: 1,
    })
    expect(res.body.data.draft.nodes.scheduling.duration_minutes).toBe(60)
    const v3 = res.body.data.published?.id ?? ''
    const again = await A.client.post(`/v1/assistant/versions/${v3}/restore`, {
      expectedRevision: 3,
      note: 'Otra vez',
    })
    expect(again.status).toBe(409)
  })

  it('llevar una versión al borrador no publica; descartar vuelve a la publicada', async () => {
    const res = await A.client.post<AssistantState>(`/v1/assistant/versions/${v2}/restore`, {
      expectedRevision: 3,
      mode: 'draft',
    })
    expect(res.status).toBe(200)
    expect(res.body.data.published?.number).toBe(3)
    expect(res.body.data.changedNodes).toEqual(['scheduling'])
    const discarded = await A.client.post<AssistantState>('/v1/assistant/draft/discard', {
      expectedRevision: 4,
    })
    expect(discarded.body.data.changedNodes).toEqual([])
    expect(discarded.body.data.draft.nodes.scheduling.duration_minutes).toBe(60)
  })

  it('auditoría por la cadena existente: rutas cambiadas, nunca el contenido; evento por outbox', async () => {
    const rows = await t.su<{ action: string; diff: Record<string, unknown> }[]>`
      select action, diff from public.audit_log where tenant_id = ${A.tenantId}
        and action like 'assistant.%' order by created_at, id`
    expect(rows.map((r) => r.action)).toEqual([
      'assistant.draft_saved',
      'assistant.published',
      'assistant.restored',
      'assistant.draft_saved',
      'assistant.draft_discarded',
    ])
    expect(rows[1]?.diff).toEqual({ number: 2, paths: ['nodes.scheduling.duration_minutes'] })
    expect(JSON.stringify(rows)).not.toContain('Somos Andes')
    const [chain] = await t.su<{ first_broken_seq: string | null }[]>`
      select first_broken_seq from public.verify_audit_chain(${A.tenantId})`
    expect(chain?.first_broken_seq).toBeNull()
    const events = await t.su<{ payload: { number: number; source: string } }[]>`
      select payload from public.outbox_events where tenant_id = ${A.tenantId}
        and type = 'assistant.published' order by created_at`
    expect(events.map((e) => [e.payload.number, e.payload.source])).toEqual([
      [2, 'publish'],
      [3, 'restore'],
    ])
  })

  it('aislamiento: una versión de otra inmobiliaria da el mismo 404 que una inexistente', async () => {
    await state(B.client)
    const foreign = await B.client.get(`/v1/assistant/versions/${v1}`)
    const none = await B.client.get(`/v1/assistant/versions/${randomUUID()}`)
    expect(foreign.status).toBe(404)
    expect(foreign.body).toEqual(none.body)
    const restore = await B.client.post(`/v1/assistant/versions/${v1}/restore`, {
      expectedRevision: 0,
      note: 'Ajena',
    })
    expect(restore.status).toBe(404)
    const list = await B.client.get<Paginated<AssistantVersionSummary>>('/v1/assistant/versions')
    expect(list.body.data.items.map((v) => v.number)).toEqual([1])
  })
})

describe('GET /v1/tenant (hallazgo de seguridad del diseño)', () => {
  it('el asesor no recibe las instrucciones del asistente; el admin sí', async () => {
    const asAgent = await agent.get<Tenant>('/v1/tenant')
    expect(asAgent.status).toBe(200)
    expect(asAgent.body.data.botPrompt).toBeNull()
    expect(asAgent.body.data.name).toBe('Asistente Andes')
    const asAdmin = await A.client.get<Tenant>('/v1/tenant')
    expect(asAdmin.body.data.botPrompt).toBe('Somos Andes. Atiende con calidez.')
  })
})
