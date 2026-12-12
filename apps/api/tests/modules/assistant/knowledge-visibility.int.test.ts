import {
  type AssistantSearchTestResult,
  type Document,
  documentSchema,
  type Paginated,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildTestApp, fakeAi, type TestApp } from '../../../src/integrations/testing'
import { retrieveKnowledge } from '../../../src/modules/assistant/knowledge'
import { botCtx } from '../../../src/modules/messaging/store'
import { type Client, cleanupTestData, type IntApp, registerTenant } from '../../support/int-app'
import { addMember } from '../users/team.test-helper'

/*
 * (SEC-29) — El Empleado IA solo usa los documentos de Conocimiento MARCADOS para él
 * (`documents.visible_to_bot`, PATCH /v1/documents/:id), del propio tenant (RLS), y sus fragmentos
 * llegan al modelo sin datos privados (cédulas, teléfonos y nombres de propietarios, cifras
 * internas). Apagar un documento aplica en la siguiente búsqueda, sin reprocesar.
 */

const ONE_HOT = `[${Array.from({ length: 1536 }, (_v, i) => (i === 0 ? 1 : 0)).join(',')}]`
const PUBLIC = 'Recibimos mascotas pequeñas. El estudio de arrendamiento tarda 2 días hábiles.'
const PRIVATE =
  'Contrato de mandato: propietario Hernán Ortiz Mejía, C.C. 1.023.456.789, celular 3155550103. ' +
  'La comisión pactada es del 3% y el precio mínimo que acepta es $585.000.000. ' +
  'El estudio se entrega firmado.'

const ai = fakeAi()
let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let agent: Client
let reader: Client
let publicDoc: string
let privateDoc: string

async function addDoc(tenantId: string, filename: string, content: string): Promise<string> {
  const [d] = await t.admin<{ id: string }[]>`
    insert into public.documents (tenant_id, filename, file_url, status)
    values (${tenantId}, ${filename}, ${`/media/x/${filename}`}, 'ready') returning id`
  const id = d?.id ?? ''
  await t.admin`
    insert into public.document_chunks (document_id, tenant_id, content, chunk_index, embedding)
    values (${id}, ${tenantId}, ${content}, 0, ${ONE_HOT}::vector)`
  return id
}

const search = (c: Client) =>
  c.post<AssistantSearchTestResult>('/v1/assistant/knowledge/search-test', { query: 'estudio' })

/** La misma búsqueda del turno real (contexto del Empleado IA, RLS del tenant). */
const asAssistant = (tenantId: string) =>
  retrieveKnowledge(
    { ai: ai.ai, run: (fn) => t.deps.data.withTenant(botCtx(tenantId), fn) },
    tenantId,
    'estudio de arrendamiento',
    { enabled: true, precision: 'normal', top_k: 5, max_context_chars: 4000 } as never,
  )

beforeAll(async () => {
  t = await buildTestApp({ ai })
  A = await registerTenant(t.app, 'Conocimiento Andes')
  B = await registerTenant(t.app, 'Conocimiento Brisas')
  agent = (await addMember(t as unknown as IntApp, A.client, 'agent')).client
  reader = (await addMember(t as unknown as IntApp, A.client, 'read_only')).client
  await t.admin`insert into public.owners (tenant_id, name, phone) values
    (${A.tenantId}, 'Hernán Ortiz Mejía', '+573155550103')`
  publicDoc = await addDoc(A.tenantId, 'preguntas-frecuentes.md', PUBLIC)
  privateDoc = await addDoc(A.tenantId, 'contrato-mandato.pdf', PRIVATE)
}, 120_000)

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('documentos marcados para el Empleado IA', () => {
  it('un documento nuevo queda visible y la lista dice cuáles puede usar', async () => {
    const res = await A.client.get<Paginated<Document>>('/v1/documents')
    expect(res.status).toBe(200)
    const docs = res.body.data.items.map((d) => documentSchema.parse(d))
    expect(docs.map((d) => [d.filename, d.visibleToBot]).sort()).toEqual([
      ['contrato-mandato.pdf', true],
      ['preguntas-frecuentes.md', true],
    ])
  })

  it('apagar un documento lo saca de la búsqueda en el acto (y volver a encenderlo, lo devuelve)', async () => {
    expect((await asAssistant(A.tenantId)).chunks.map((c) => c.documentName).sort()).toEqual([
      'contrato-mandato.pdf',
      'preguntas-frecuentes.md',
    ])
    const off = await A.client.patch<Document>(`/v1/documents/${privateDoc}`, {
      visibleToBot: false,
    })
    expect(off.status).toBe(200)
    expect(off.body.data).toMatchObject({ id: privateDoc, visibleToBot: false, status: 'ready' })

    const turn = await asAssistant(A.tenantId)
    expect(turn.chunks.map((c) => c.documentName)).toEqual(['preguntas-frecuentes.md'])
    expect(turn.context).toBe(PUBLIC)
    const panel = await search(A.client)
    expect(panel.body.data.results.map((r) => r.documentName)).toEqual(['preguntas-frecuentes.md'])

    // Con todos apagados, el asistente se queda sin conocimiento (no «cae» a los ocultos).
    await A.client.patch(`/v1/documents/${publicDoc}`, { visibleToBot: false })
    expect(await asAssistant(A.tenantId)).toMatchObject({ chunks: [], context: null })
    await A.client.patch(`/v1/documents/${publicDoc}`, { visibleToBot: true })
    expect((await asAssistant(A.tenantId)).chunks).toHaveLength(1)
  })

  it('quién puede marcar: admin y asesor; solo lectura no ve documentos (404); otra inmobiliaria 404; cuerpo inválido 400', async () => {
    const body = { visibleToBot: false }
    // «Solo lectura» no ve los documentos del Empleado IA: 404 genérico (sin fuga).
    expect((await reader.patch(`/v1/documents/${publicDoc}`, body)).status).toBe(404)
    const other = await B.client.patch<{ error?: { code: string } }>(
      `/v1/documents/${publicDoc}`,
      body,
    )
    const missing = await B.client.patch<{ error?: { code: string } }>(
      '/v1/documents/00000000-0000-4000-8000-000000000000',
      body,
    )
    // Recurso ajeno = mismo 404 que uno inexistente.
    expect([other.status, missing.status]).toEqual([404, 404])
    expect(other.body).toEqual(missing.body)
    expect((await agent.patch(`/v1/documents/${publicDoc}`, { visibleToBot: true })).status).toBe(
      200,
    )
    const bad = await A.client.patch(`/v1/documents/${publicDoc}`, { visibleToBot: 'si', x: 1 })
    expect(bad.status).toBe(400)
    const [row] = await t.admin<{ visible_to_bot: boolean }[]>`
      select visible_to_bot from public.documents where id = ${publicDoc}`
    expect(row?.visible_to_bot).toBe(true)
  })

  it('RLS: otra inmobiliaria nunca recibe fragmentos ajenos, ni con el mismo vector', async () => {
    expect(await asAssistant(B.tenantId)).toMatchObject({ chunks: [], context: null })
    expect((await search(B.client)).body.data.results).toEqual([])
    // Aunque se pida el tenant de A con la sesión (RLS) de B, la base no devuelve nada.
    const crossed = await retrieveKnowledge(
      { ai: ai.ai, run: (fn) => t.deps.data.withTenant(botCtx(B.tenantId), fn) },
      A.tenantId,
      'estudio',
      { enabled: true, precision: 'normal', top_k: 5, max_context_chars: 4000 } as never,
    )
    expect(crossed.chunks).toEqual([])
  })
})

describe('sin datos privados en lo que llega al modelo', () => {
  it('cédulas, teléfonos, nombres de propietarios y cifras internas salen enmascarados', async () => {
    await A.client.patch(`/v1/documents/${privateDoc}`, { visibleToBot: true })
    const turn = await asAssistant(A.tenantId)
    const chunk = turn.chunks.find((c) => c.documentName === 'contrato-mandato.pdf')
    expect(chunk?.content).toBe(
      'Contrato de mandato: propietario [dato privado], [dato privado], celular [dato privado]. ' +
        '[dato interno] El estudio se entrega firmado.',
    )
    for (const secret of ['Hernán', '1.023.456.789', '3155550103', '3%', '585.000.000']) {
      expect(turn.context).not.toContain(secret)
    }
    // El panel («Probar búsqueda») muestra exactamente lo mismo que vería el modelo.
    const panel = await search(A.client)
    expect(panel.body.data.results.map((r) => r.content)).toContain(chunk?.content)
  })
})
