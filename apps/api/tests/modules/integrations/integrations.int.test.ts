import { type MessagePage, messagePageSchema } from '@inmobiliaria/contracts'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeFetch,
  fakeProvider,
  jsonResponse,
  type TestApp,
  testClock,
} from '../../../src/integrations/testing'
import { dispatchOutbox } from '../../../src/jobs/outbox'
import { extractDocumentText } from '../../../src/modules/documents/rag'
import { smtpNet } from '../../../src/modules/integrations/smtp-guard'
import { webhookNet } from '../../../src/modules/webhooks-out/ssrf'
import { type Client, cleanupTestData, registerTenant } from '../../support/int-app'

/** PDF mínimo válido (una página con texto) con tabla xref correcta. */
function minimalPdf(text: string): Uint8Array {
  const stream = `BT /F1 18 Tf 72 720 Td (${text}) Tj ET`
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  objs.forEach((o, i) => {
    offsets.push(out.length)
    out += `${i + 1} 0 obj\n${o}\nendobj\n`
  })
  const xref = out.length
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`
  for (const off of offsets) out += `${String(off).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new TextEncoder().encode(out)
}

const http = fakeFetch(
  (r) =>
    r.url.includes('api.wasi.co') && r.url.includes('/company/details')
      ? jsonResponse({ status: 'success', id_company: 1 })
      : null,
  (r) => (r.url === 'https://api.stripe.com/v1/account' ? jsonResponse({ id: 'acct_123' }) : null),
)
const provider = fakeProvider('evolution')
const clock = testClock()
let t: TestApp
let admin: Client
let tenantId: string

beforeAll(async () => {
  t = await buildTestApp({ fetch: http.fetch, provider, clock })
  const reg = await registerTenant(t.app)
  admin = reg.client
  tenantId = reg.tenantId
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('integraciones por tenant', () => {
  it('lista las 7 sin configurar y sin secretos', async () => {
    const r = await admin.get<{
      items: { kind: string; configured: boolean; secretsSet: string[] }[]
    }>('/v1/integrations')
    expect(r.status).toBe(200)
    expect(r.body.data.items).toHaveLength(7)
    expect(r.body.data.items.every((i) => !i.configured && i.secretsSet.length === 0)).toBe(true)
  })

  it('PUT cifra los secretos y nunca los devuelve; null los borra; prueba de conexión', async () => {
    const token = 'wasi-token-super-secreto-123'
    const put = await admin.call<{
      configured: boolean
      secretsSet: string[]
      source: string
      config: Record<string, unknown>
    }>('PUT', '/v1/integrations/wasi', {
      json: {
        enabled: true,
        config: {
          id_company: '9876',
          api_url: 'https://api.wasi.co/v1',
          defaults: { id_country: 1 },
        },
        secrets: { token },
      },
    })
    expect(put.status).toBe(200)
    expect(put.body.data).toMatchObject({
      configured: true,
      secretsSet: ['token'],
      source: 'tenant',
    })
    expect(put.body.data.config).toMatchObject({ id_company: '9876', defaults: { id_country: 1 } })
    const all =
      JSON.stringify((await admin.get('/v1/integrations')).body) +
      JSON.stringify((await admin.get('/v1/integrations/wasi')).body)
    expect(all).not.toContain(token)
    const [row] = await t.admin<{ secrets_encrypted: string }[]>`
      select secrets_encrypted from public.integration_settings where tenant_id = ${tenantId} and kind = 'wasi'`
    expect(row?.secrets_encrypted).toMatch(/^v1\./)
    expect(row?.secrets_encrypted).not.toContain(token)

    const test = await admin.post<{ ok: boolean; message: string }>('/v1/integrations/wasi/test')
    expect(test.body.data).toEqual({ ok: true, message: 'Credenciales de Wasi válidas' })
    const wasiCall = http.calls.find((c) => c.url.includes('/company/details'))
    expect(wasiCall?.url).toContain('id_company=9876')

    // Omitir el secreto lo conserva; null lo borra.
    await admin.call('PUT', '/v1/integrations/wasi', { json: { enabled: true } })
    expect(
      (await admin.get<{ secretsSet: string[] }>('/v1/integrations/wasi')).body.data.secretsSet,
    ).toEqual(['token'])
    const cleared = await admin.call<{ configured: boolean; secretsSet: string[] }>(
      'PUT',
      '/v1/integrations/wasi',
      { json: { secrets: { token: null } } },
    )
    expect(cleared.body.data).toMatchObject({ configured: false, secretsSet: [] })
  })

  it('configuración inválida → 400; tipo desconocido → 400; la prueba dice qué falta o si está apagada', async () => {
    const bad = await admin.call('PUT', '/v1/integrations/twilio', {
      json: { config: { account_sid: 'nope' } },
    })
    expect(bad.status).toBe(400)
    expect((await admin.get('/v1/integrations/otra')).status).toBe(400)
    const notionTest = async () =>
      (await admin.post<{ ok: boolean; message: string }>('/v1/integrations/notion/test')).body.data
    expect(await notionTest()).toEqual({
      ok: false,
      message: 'No configurada: pulsa «Conectar» y completa sus datos',
    })
    // Con datos a medias dice QUÉ falta (mismos nombres que los campos del panel).
    await admin.call('PUT', '/v1/integrations/notion', {
      json: { enabled: true, config: { database_id: 'a1b2c3d4e5f60718' } },
    })
    expect(await notionTest()).toEqual({
      ok: false,
      message: 'No configurada: falta el ID de la base «Propietarios» y el token de integración',
    })
    // Completa pero apagada: lo dice en vez de "no configurada".
    await admin.call('PUT', '/v1/integrations/notion', {
      json: {
        enabled: false,
        config: { database_id: 'a1b2c3d4e5f60718', owners_database_id: 'f6e5d4c3b2a10918' },
        secrets: { token: 'secret_notion_prueba' },
      },
    })
    expect((await notionTest()).message).toBe(
      'Está deshabilitada: actívala con el interruptor para usarla',
    )
    await admin.call('DELETE', '/v1/integrations/notion')
  })

  it('stripe: prueba real contra el proveedor simulado', async () => {
    await admin.call('PUT', '/v1/integrations/stripe', {
      json: { enabled: true, config: {}, secrets: { secret_key: 'sk_test_123' } },
    })
    const r = await admin.post<{ ok: boolean }>('/v1/integrations/stripe/test')
    expect(r.body.data.ok).toBe(true)
    expect(http.calls.find((c) => c.url.includes('stripe'))?.headers.authorization).toBe(
      'Bearer sk_test_123',
    )
  })
})

describe('SMTP del tenant sin escaneo de la red interna (SEC-18)', () => {
  type Saved = { status: number; body: { error?: { message: string; details?: unknown } } }
  const putEmail = (config: Record<string, unknown>) =>
    admin.call('PUT', '/v1/integrations/email', {
      json: { enabled: true, config: { from: 'Inmobiliaria <hola@inmo.test>', ...config } },
    }) as Promise<Saved>
  const testEmail = async () =>
    (await admin.post<{ ok: boolean; message: string }>('/v1/integrations/email/test')).body.data

  afterEach(() => vi.restoreAllMocks())

  it('al guardar: solo puertos de correo y hosts públicos (también por DNS)', async () => {
    const resolve = vi.spyOn(webhookNet, 'resolve')
    resolve.mockResolvedValue([{ address: '93.184.215.14', family: 4 }])
    for (const port of [5432, 4200, 80, 22, 6379]) {
      const r = await putEmail({ host: 'smtp.correo.test', port })
      expect(r.status, String(port)).toBe(400)
      expect(r.body.error?.message, String(port)).toContain('Puerto SMTP no permitido')
    }
    for (const host of [
      '127.0.0.1',
      '10.0.0.5',
      '169.254.169.254',
      '[::1]',
      '::ffff:127.0.0.1',
      'localhost',
      'db',
      'inmobiliaria-api',
      'ai.internal',
      'mail.local',
      'user@smtp.correo.test',
      'smtp.correo.test:5432',
    ]) {
      const r = await putEmail({ host, port: 587 })
      expect(r.status, host).toBe(400)
      expect(r.body.error?.message, host).toContain('Servidor SMTP no permitido')
    }
    // Dominio "público" que resuelve a una IP privada: también se rechaza.
    resolve.mockResolvedValue([
      { address: '93.184.215.14', family: 4 },
      { address: '172.18.0.4', family: 4 },
    ])
    expect((await putEmail({ host: 'smtp.correo.test', port: 587 })).status).toBe(400)
    resolve.mockResolvedValue([{ address: '93.184.215.14', family: 4 }])
    for (const port of [25, 465, 587, 2525]) {
      expect((await putEmail({ host: 'smtp.correo.test', port })).status, String(port)).toBe(200)
    }
  })

  it('al probar: se revalida el DNS, se conecta a la IP validada y el error es genérico', async () => {
    const resolve = vi.spyOn(webhookNet, 'resolve')
    resolve.mockResolvedValue([{ address: '93.184.215.14', family: 4 }])
    expect((await putEmail({ host: 'smtp.correo.test', port: 587 })).status).toBe(200)

    const seen: Record<string, unknown>[] = []
    let fails = false
    vi.spyOn(smtpNet, 'createTransport').mockImplementation((options) => {
      seen.push(options as Record<string, unknown>)
      return {
        verify: async () => {
          if (fails) throw new Error('connect ECONNREFUSED 93.184.215.14:587')
          return true
        },
        close: () => {},
      } as unknown as ReturnType<typeof smtpNet.createTransport>
    })
    expect(await testEmail()).toEqual({ ok: true, message: 'Servidor SMTP accesible' })
    expect(seen[0]).toMatchObject({
      host: '93.184.215.14',
      port: 587,
      tls: { servername: 'smtp.correo.test' },
    })

    fails = true
    const failed = await testEmail()
    expect(failed.ok).toBe(false)
    expect(failed.message).not.toMatch(/ECONNREFUSED|93\.184|587/)

    // DNS rebinding: ahora resuelve a la red interna → no se conecta.
    resolve.mockResolvedValue([{ address: '172.18.0.2', family: 4 }])
    const before = seen.length
    expect(await testEmail()).toMatchObject({ ok: false })
    expect(seen.length).toBe(before)
    await admin.call('DELETE', '/v1/integrations/email')
  })
})

describe('documentos RAG', () => {
  it('extrae texto de un PDF con unpdf', async () => {
    const text = await extractDocumentText(
      minimalPdf('Horario de oficina de 8 a 5'),
      'application/pdf',
    )
    expect(text).toContain('Horario de oficina de 8 a 5')
  })

  it('subida → pending + evento → worker: chunks + embeddings → ready; borrado en cascada', async () => {
    const form = new FormData()
    form.set(
      'file',
      new File([minimalPdf('Politica de mascotas: se permiten perros pequenos')], 'politicas.pdf', {
        type: 'application/pdf',
      }),
    )
    const up = await admin.call<{ id: string; status: string }>('POST', '/v1/documents', { form })
    expect(up.status).toBe(201)
    expect(up.body.data.status).toBe('pending')
    clock.set(new Date(Date.now() + 1000))
    await dispatchOutbox(t.deps)
    const doc = await admin.get<{ status: string; chunkCount: number }>(
      `/v1/documents/${up.body.data.id}`,
    )
    expect(doc.body.data).toMatchObject({ status: 'ready', chunkCount: 1 })
    const [c] = await t.admin<{ n: number; dims: number }[]>`
      select count(*)::int as n, max(vector_dims(embedding))::int as dims from public.document_chunks where document_id = ${up.body.data.id}`
    expect(c).toEqual({ n: 1, dims: 1536 })
    const del = await admin.del(`/v1/documents/${up.body.data.id}`)
    expect(del.status).toBe(200)
    const [after] = await t.admin<
      { n: number }[]
    >`select count(*)::int as n from public.document_chunks where document_id = ${up.body.data.id}`
    expect(after?.n).toBe(0)
  })

  it('rechaza contenido que no coincide con la firma (415) y tipos no permitidos', async () => {
    const fake = new FormData()
    fake.set('file', new File(['<html>no soy pdf</html>'], 'x.pdf', { type: 'application/pdf' }))
    expect((await admin.call('POST', '/v1/documents', { form: fake })).status).toBe(415)
    const exe = new FormData()
    exe.set('file', new File(['MZ'], 'x.exe', { type: 'application/octet-stream' }))
    expect((await admin.call('POST', '/v1/documents', { form: exe })).status).toBe(415)
  })

  it('si la IA falla el documento queda en error con el motivo', async () => {
    const form = new FormData()
    form.set('file', new File(['texto plano para indexar'], 'notas.txt', { type: 'text/plain' }))
    const up = await admin.call<{ id: string }>('POST', '/v1/documents', { form })
    const original = t.ai.ai.embeddings
    t.ai.ai.embeddings = async () => {
      throw new Error('AI_NOT_CONFIGURED')
    }
    try {
      clock.set(new Date(Date.now() + 1000))
      await dispatchOutbox(t.deps)
    } finally {
      t.ai.ai.embeddings = original
    }
    const doc = await admin.get<{ status: string; errorMessage: string }>(
      `/v1/documents/${up.body.data.id}`,
    )
    expect(doc.body.data.status).toBe('error')
    expect(doc.body.data.errorMessage).toContain('AI_NOT_CONFIGURED')
  })
})

describe('respuesta manual desde el dashboard', () => {
  it('guarda el mensaje (assistant + usuario), pausa el bot y el worker lo envía (delivery sent)', async () => {
    await connectDefaultChannel(t, tenantId)
    const [lead] = await t.admin<
      { id: string }[]
    >`insert into public.leads (tenant_id, phone, name) values (${tenantId}, '+573007778899', 'Cliente') returning id`
    const [conv] = await t.admin<
      { id: string }[]
    >`insert into public.conversations (tenant_id, lead_id) values (${tenantId}, ${lead?.id ?? ''}) returning id`
    // la respuesta humana exige que el cliente haya escrito (ventana de 24 h).
    await t.admin`insert into public.messages (tenant_id, conversation_id, role, content, created_at)
      values (${tenantId}, ${conv?.id ?? ''}, 'user', 'Buenas', now() - interval '5 minutes')`
    const r = await admin.post<{ id: string; role: string; author: string }>(
      `/v1/conversations/${conv?.id}/messages`,
      { content: 'Hola, soy tu asesora' },
    )
    expect(r.status).toBe(201)
    expect(r.body.data.role).toBe('assistant')
    expect(r.body.data.author).toBe('agent')
    const [m] = await t.admin<{ sender_user_id: string | null; delivery_status: string }[]>`
      select sender_user_id, delivery_status from public.messages where id = ${r.body.data.id}`
    expect(m?.sender_user_id).not.toBeNull()
    expect(m?.delivery_status).toBe('pending')
    const [c] = await t.admin<
      { bot_paused: boolean; bot_paused_reason: string }[]
    >`select bot_paused, bot_paused_reason from public.conversations where id = ${conv?.id ?? ''}`
    expect(c).toEqual({ bot_paused: true, bot_paused_reason: 'agent_reply' })
    clock.set(new Date(Date.now() + 1000))
    await dispatchOutbox(t.deps)
    expect(provider.sent.find((s) => s.to === '+573007778899')?.text).toBe('Hola, soy tu asesora')
    const status = await admin.get<{ deliveryStatus: string }>(
      `/v1/conversations/${conv?.id}/messages/${r.body.data.id}/delivery`,
    )
    expect(status.body.data.deliveryStatus).toBe('sent')
    // 5.5: la lista distingue cliente, bot y asesor (+ estado de entrega).
    await t.admin`insert into public.messages (tenant_id, conversation_id, role, content, created_at)
      values (${tenantId}, ${conv?.id ?? ''}, 'user', 'Hola', now() - interval '2 minutes'),
             (${tenantId}, ${conv?.id ?? ''}, 'assistant', 'Soy el asistente', now() - interval '1 minute')`
    const page = await admin.get<MessagePage>(`/v1/conversations/${conv?.id}/messages`)
    const parsed = messagePageSchema.parse(page.body.data)
    expect(parsed.items.map((m) => [m.author, m.content])).toEqual([
      ['customer', 'Buenas'],
      ['customer', 'Hola'],
      ['bot', 'Soy el asistente'],
      ['agent', 'Hola, soy tu asesora'],
    ])
    expect(parsed.items.at(-1)?.deliveryStatus).toBe('sent')
    // Reprocesar el mismo evento no reenvía.
    provider.clear()
    await t.admin`update public.outbox_events set processed_at = null, available_at = now() - interval '1 minute'
      where tenant_id = ${tenantId} and type = 'message.outbound_requested'`
    clock.set(new Date(Date.now() + 1000))
    await dispatchOutbox(t.deps)
    expect(provider.sent).toHaveLength(0)
  })
})
