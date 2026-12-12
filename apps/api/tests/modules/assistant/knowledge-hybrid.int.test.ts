import type { AssistantState } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Tx } from '../../../src/db/client'
import { buildTestApp, fakeAi, type TestApp } from '../../../src/integrations/testing'
import { type KnowledgeResult, retrieveKnowledge } from '../../../src/modules/assistant/knowledge'
import { turnKnowledge } from '../../../src/modules/assistant/knowledge-turn'
import { processDocument } from '../../../src/modules/documents/rag'
import { botCtx } from '../../../src/modules/messaging/store'
import { type Client, cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * Conocimiento:
 *  1. búsqueda HÍBRIDA (significado + palabras, RRF): lo que coincide por las dos sube; la
 *     precisión estricta no admite lo que solo coincide por palabras; sin embeddings queda la
 *     búsqueda por palabras;
 *  2. la herramienta `buscar_conocimiento` (pasarela `search-knowledge`): misma búsqueda, solo del
 *     tenant de la credencial, fragmentos filtrados;
 *  3. el turno precarga solo lo seguro cuando la IA tiene la herramienta (respaldo sin ella);
 *  4. el troceado respeta `chunk_chars`/`chunk_overlap` publicados y cambiarlos reprocesa.
 */

const SERVICE_KEY = 's'.repeat(40)
/** Vector con estas primeras componentes (el resto en 0). */
const vec = (head: number[]) =>
  `[${Array.from({ length: 1536 }, (_v, j) => head[j] ?? 0).join(',')}]`
// El embedding falso de una consulta es el eje 0: [1] = mismo significado (similitud 1),
// [0.8, 0.6] = parecido (0,8), [0, 1] = nada que ver (0).
const BOTH = 'Se permiten mascotas pequeñas en todos los apartamentos.'
const TEXT_ONLY = 'Las mascotas grandes pagan un depósito adicional de un canon.'
const VECTOR_ONLY = 'El estudio de arrendamiento tarda dos días hábiles.'

const ai = fakeAi()
let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>

async function addDoc(tenantId: string, filename: string, chunks: [string, number[]][]) {
  const [d] = await t.admin<{ id: string }[]>`
    insert into public.documents (tenant_id, filename, file_url, status)
    values (${tenantId}, ${filename}, ${`/media/x/${filename}`}, 'ready') returning id`
  const id = d?.id ?? ''
  let i = 0
  for (const [content, axis] of chunks) {
    await t.admin`
      insert into public.document_chunks (document_id, tenant_id, content, chunk_index, embedding)
      values (${id}, ${tenantId}, ${content}, ${i++}, ${vec(axis)}::vector)`
  }
  return id
}

const node = (precision: 'strict' | 'normal' | 'broad') =>
  ({ enabled: true, precision, top_k: 5, max_context_chars: 4000 }) as const

const search = (tenantId: string, query: string, precision: 'strict' | 'normal' = 'normal') =>
  retrieveKnowledge(
    { ai: ai.ai, run: (fn) => t.deps.data.withTenant(botCtx(tenantId), fn) },
    tenantId,
    query,
    node(precision),
  )

async function gateway(body: Record<string, unknown>, tenant = A.tenantId) {
  const res = await t.app.request('/internal/bot/search-knowledge', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${SERVICE_KEY}`,
      'X-Tenant-Id': tenant,
    },
    body: JSON.stringify(body),
  })
  return {
    status: res.status,
    body: (await res.json()) as {
      data: { found: number; context: string | null; fragments: { content: string }[] }
    },
  }
}

beforeAll(async () => {
  t = await buildTestApp({ ai })
  A = await registerTenant(t.app, 'Híbrida Andes')
  B = await registerTenant(t.app, 'Híbrida Brisas')
  await addDoc(A.tenantId, 'faq.md', [
    [BOTH, [1]],
    [TEXT_ONLY, [0, 1]],
    [VECTOR_ONLY, [0.8, 0.6]],
  ])
}, 120_000)

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('búsqueda híbrida', () => {
  it('fusiona significado y palabras: lo que coincide por las dos va primero', async () => {
    const r = await search(A.tenantId, '¿aceptan mascotas pequeñas?')
    expect(r.hasDocuments).toBe(true)
    expect(r.chunks.map((c) => [c.content, c.match])).toEqual([
      [BOTH, 'both'],
      // RRF: puesto 2 por significado y puesto 2 por palabras empatan; desempata la similitud.
      [VECTOR_ONLY, 'vector'],
      [TEXT_ONLY, 'text'],
    ])
    expect(r.chunks.map((c) => c.similarity)).toEqual([1, 0.8, 0])
  })

  it('precisión estricta: lo que solo coincide por palabras no entra', async () => {
    const r = await search(A.tenantId, '¿aceptan mascotas pequeñas?', 'strict')
    expect(r.chunks.map((c) => c.match)).toEqual(['both', 'vector'])
  })

  it('sin embeddings (proveedor caído) sigue la búsqueda por palabras', async () => {
    const down = {
      embeddings: async () => {
        throw new Error('proveedor caído')
      },
    }
    const run = <T>(fn: (tx: Tx) => Promise<T>) => t.deps.data.withTenant(botCtx(A.tenantId), fn)
    const r = await retrieveKnowledge({ ai: down, run }, A.tenantId, 'mascotas', node('normal'))
    expect(r.chunks.map((c) => c.content).sort()).toEqual([BOTH, TEXT_ONLY].sort())
    expect(r.chunks.every((c) => c.match === 'text')).toBe(true)
    const strict = await retrieveKnowledge(
      { ai: down, run },
      A.tenantId,
      'mascotas',
      node('strict'),
    )
    expect(strict.chunks).toEqual([])
  })

  it('otra inmobiliaria no tiene documentos ni recibe los ajenos', async () => {
    const r = await search(B.tenantId, 'mascotas')
    expect(r).toMatchObject({ hasDocuments: false, chunks: [], context: null })
  })
})

describe('herramienta buscar_conocimiento (pasarela search-knowledge)', () => {
  it('devuelve los fragmentos de la búsqueda híbrida del tenant de la credencial', async () => {
    const r = await gateway({ tenant_id: A.tenantId, query: 'mascotas', precision: 'strict' })
    expect(r.status).toBe(200)
    expect(r.body.data.fragments.map((f) => f.content)).toEqual([BOTH, VECTOR_ONLY])
    expect(r.body.data.found).toBe(2)
  })

  it('otro tenant: vacío; tenant distinto al de la credencial: 403; cuerpo inválido: 400', async () => {
    const other = await gateway({ tenant_id: B.tenantId, query: 'mascotas' }, B.tenantId)
    expect(other.body.data).toEqual({ found: 0, context: null, fragments: [] })
    expect((await gateway({ tenant_id: A.tenantId, query: 'mascotas' }, B.tenantId)).status).toBe(
      403,
    )
    expect((await gateway({ tenant_id: A.tenantId, query: 'x' })).status).toBe(400)
    expect((await gateway({ tenant_id: A.tenantId, query: 'mascotas', top_k: 99 })).status).toBe(
      400,
    )
  })
})

describe('precarga del turno', () => {
  it('con la herramienta solo precarga lo seguro; sin ella, todo (respaldo)', async () => {
    const found = (await search(A.tenantId, 'mascotas')) as KnowledgeResult
    const withTool = turnKnowledge(found, ['buscar_conocimiento'])
    expect(withTool.tool).toBe(true)
    expect(withTool.rag?.context).toBe(BOTH)
    expect(withTool.rag?.chunks.filter((c) => c.used).map((c) => c.content)).toEqual([BOTH])
    const without = turnKnowledge(found, ['buscar_propiedades'])
    expect(without.tool).toBe(false)
    expect(without.rag?.context).toBe(found.context)
    expect(without.rag?.chunks.filter((c) => c.used)).toHaveLength(3)
    // Sin documentos la herramienta sobra.
    const none = await search(B.tenantId, 'mascotas')
    expect(turnKnowledge(none, ['buscar_conocimiento']).tool).toBe(false)
  })
})

describe('troceado configurable', () => {
  let client: Client
  const state = async () => (await client.get<AssistantState>('/v1/assistant')).body.data

  it('usa chunk_chars/chunk_overlap publicados y cambiarlos reprocesa los documentos', async () => {
    client = A.client
    const s0 = await state()
    const patched = await client.patch<AssistantState>('/v1/assistant/draft/nodes/knowledge', {
      expectedRevision: s0.draftRevision,
      values: { chunk_chars: 600, chunk_overlap: 80 },
    })
    expect(patched.status).toBe(200)
    const pub = await client.post<AssistantState>('/v1/assistant/publish', {
      expectedRevision: patched.body.data.draftRevision,
      note: 'Fragmentos más cortos',
    })
    expect(pub.status).toBe(200)
    // El documento listo volvió a «pendiente» con su evento en el outbox (misma transacción).
    const [doc] = await t.admin<{ id: string; status: string }[]>`
      select id, status from public.documents where tenant_id = ${A.tenantId}`
    expect(doc?.status).toBe('pending')
    const [ev] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.outbox_events
      where tenant_id = ${A.tenantId} and type = 'document.uploaded'
        and payload ->> 'documentId' = ${doc?.id ?? ''}`
    expect(ev?.n).toBe(1)

    // El worker trocea con la configuración publicada.
    const calls: { maxChars?: number; overlap?: number }[] = []
    const original = t.deps.integrations.ai.chunk
    t.deps.integrations.ai.chunk = async (text, opts) => {
      calls.push(opts ?? {})
      return [text]
    }
    t.deps.integrations.loadMedia = async () => ({
      data: new TextEncoder().encode(BOTH),
      mimeType: 'text/plain',
    })
    try {
      await processDocument(t.deps, A.tenantId, doc?.id ?? '')
    } finally {
      t.deps.integrations.ai.chunk = original
    }
    expect(calls).toEqual([{ maxChars: 600, overlap: 80 }])
    const [after] = await t.admin<{ status: string }[]>`
      select status from public.documents where id = ${doc?.id ?? ''}`
    expect(after?.status).toBe('ready')
  })
})
