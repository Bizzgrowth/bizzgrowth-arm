import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { EscalationAttachment, EscalationCreateResult } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createMediaSigner, mediaSigningSecret } from '../../src/lib/media-access'
import { testEnv } from '../../src/test-env'
import { seed } from '../support/db/helpers'
import { buildIntApp, Client, type IntApp } from '../support/int-app'

/*
 * Archivos privados en /media: documentos, adjuntos de escalaciones,
 * multimedia de WhatsApp y originales de logo/avatar solo con sesión del MISMO tenant y permiso
 * de lectura del recurso, o con URL firmada vigente; originales de multimedia, carpetas internas
 * y rutas no reconocidas nunca. Todo rechazo → 404 genérico (no revela si el archivo existe).
 */

let t: IntApp
const andina = seed.tenant('andina')
const doc = `${andina}/documents/${randomUUID()}.pdf`
const attachment = `${andina}/escalations/${randomUUID()}.png`
const source = `${andina}/properties/${randomUUID()}/source.jpg`
const whatsapp = `${andina}/whatsapp/${randomUUID()}.ogg`
const logoOriginal = `${andina}/branding/logo-original-${randomUUID()}.png`
const adminId = seed.user('andina', 'admin')
const avatarOriginal = `${andina}/avatars/${adminId}-original-${randomUUID()}.jpg`
const internal = '.tus/subida-a-medias'
const signer = createMediaSigner(
  mediaSigningSecret({ BETTER_AUTH_SECRET: testEnv.BETTER_AUTH_SECRET }),
  3600,
)
const users: Record<string, Client> = {}

async function put(key: string) {
  const file = path.join(t.storageRoot, key)
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, Buffer.from('contenido privado'))
}

beforeAll(async () => {
  t = await buildIntApp()
  for (const key of [doc, attachment, source, whatsapp, logoOriginal, avatarOriginal, internal]) {
    await put(key)
  }
  const logins: [string, string, string][] = [
    ['admin', 'admin@andina-propiedades.test', 'Admin123!Dev'],
    ['agent', 'agente@andina-propiedades.test', 'Agente123!Dev'],
    ['read_only', 'consulta@andina-propiedades.test', 'Lectura123!Dev'],
    ['other', 'admin@caribe-hogar.test', 'Admin123!Dev'],
  ]
  for (const [name, email, password] of logins) {
    const c = new Client(t.app)
    await c.signIn(email, password)
    users[name] = c
  }
  users.anonymous = new Client(t.app)
})
afterAll(async () => {
  await t.close()
})

const status = async (who: string, key: string) =>
  (await (users[who] as Client).get(`/media/${key}`)).status

describe('/media privados', () => {
  it('adjuntos de escalaciones: cualquier rol del tenant (escalations:read); otro tenant y anónimo → 404', async () => {
    expect(await status('admin', attachment)).toBe(200)
    expect(await status('agent', attachment)).toBe(200)
    expect(await status('read_only', attachment)).toBe(200)
    expect(await status('other', attachment)).toBe(404)
    expect(await status('anonymous', attachment)).toBe(404)
  })

  it('documentos: admin y agente; read_only (sin documents:read), otro tenant y anónimo → 404', async () => {
    expect(await status('admin', doc)).toBe(200)
    expect(await status('agent', doc)).toBe(200)
    expect(await status('read_only', doc)).toBe(404)
    expect(await status('other', doc)).toBe(404)
    expect(await status('anonymous', doc)).toBe(404)
  })

  it('originales de multimedia: nunca, ni para el admin del tenant', async () => {
    expect(await status('admin', source)).toBe(404)
  })

  it('el 404 de un privado existente es idéntico al de un archivo inexistente', async () => {
    const a = await (users.other as Client).get(`/media/${doc}`)
    const b = await (users.other as Client).get(`/media/${andina}/documents/${randomUUID()}.pdf`)
    expect(a.body).toEqual(b.body)
    expect(a.status).toBe(b.status)
  })

  it('multimedia de WhatsApp: roles con conversations:read del tenant; otro tenant y anónimo → 404', async () => {
    expect(await status('admin', whatsapp)).toBe(200)
    expect(await status('agent', whatsapp)).toBe(200)
    expect(await status('read_only', whatsapp)).toBe(200)
    expect(await status('other', whatsapp)).toBe(404)
    expect(await status('anonymous', whatsapp)).toBe(404)
  })

  it('originales del editor: logo con settings:read; avatar solo su dueño', async () => {
    expect(await status('admin', logoOriginal)).toBe(200)
    expect(await status('agent', logoOriginal)).toBe(200)
    expect(await status('read_only', logoOriginal)).toBe(404)
    expect(await status('anonymous', logoOriginal)).toBe(404)
    expect(await status('admin', avatarOriginal)).toBe(200)
    expect(await status('agent', avatarOriginal)).toBe(404)
    expect(await status('other', avatarOriginal)).toBe(404)
  })

  it('carpetas internas y rutas no reconocidas → 404 aunque existan (lista blanca)', async () => {
    expect(await status('admin', internal)).toBe(404)
    expect(await status('anonymous', `${andina}/otra-carpeta/x.webp`)).toBe(404)
  })

  it('URL firmada: vale sin sesión mientras está vigente; vencida o alterada → mismo 404', async () => {
    const ok = await (users.anonymous as Client).get(
      `/media/${attachment}?${signer.query(attachment)}`,
    )
    expect(ok.status).toBe(200)
    expect(ok.headers.get('cache-control')).toBe('private, no-store')
    const expired = signer.query(attachment, Date.now() - 2 * 3600_000)
    // Cambia SIEMPRE el primer carácter de la firma (si ya era '0', reemplazarlo por '0' la dejaba
    // igual y la prueba fallaba 1 de cada 64 veces).
    const tampered = signer
      .query(attachment)
      .replace(/sig=([\w-])/, (_, c: string) => `sig=${c === '0' ? '1' : '0'}`)
    const otherKey = signer.query(doc)
    const notFound = await (users.anonymous as Client).get(
      `/media/${andina}/documents/${randomUUID()}.pdf`,
    )
    for (const q of [expired, tampered, otherKey]) {
      const res = await (users.other as Client).get(`/media/${attachment}?${q}`)
      expect(res.status, q).toBe(404)
      expect(res.body).toEqual(notFound.body)
    }
    // Los originales de multimedia nunca, ni firmados.
    expect(
      (await (users.admin as Client).get(`/media/${source}?${signer.query(source)}`)).status,
    ).toBe(404)
  })

  it('la API firma en sus respuestas solo lo que el actor puede leer, y la web la usa tal cual', async () => {
    const agent = users.agent as Client
    const esc = await agent.post<EscalationCreateResult>('/v1/escalations', {
      leadId: seed.lead('andina', 'new'),
      reason: 'Prueba de adjunto firmado',
    })
    expect(esc.status).toBe(201)
    const form = new FormData()
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    )
    form.set('file', new File([png], 'foto.png', { type: 'image/png' }))
    const up = await agent.call<EscalationAttachment>(
      'POST',
      `/v1/escalations/${esc.body.data.id}/attachments`,
      { form },
    )
    expect(up.status).toBe(201)
    const list = await (users.read_only as Client).get<{ items: EscalationAttachment[] }>(
      `/v1/escalations/${esc.body.data.id}/attachments`,
    )
    const url = list.body.data.items[0]?.fileUrl ?? ''
    expect(url).toMatch(
      /^\/media\/[0-9a-f-]{36}\/escalations\/[0-9a-f-]+\.png\?exp=\d+&sig=[\w-]{43}$/,
    )
    // Se abre sin cookie (pestaña nueva, descarga); sin la firma, el anónimo recibe 404.
    expect((await (users.anonymous as Client).get(url)).status).toBe(200)
    expect((await (users.anonymous as Client).get(url.split('?')[0] ?? '')).status).toBe(404)
    // Otro tenant no ve la escalación: nunca recibe una firma de este archivo.
    expect(
      (await (users.other as Client).get(`/v1/escalations/${esc.body.data.id}/attachments`)).status,
    ).toBe(404)
  })
})
