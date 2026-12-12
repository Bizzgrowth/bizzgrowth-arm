import { randomUUID } from 'node:crypto'
import type { LeadDetail } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { outboxHandlers } from '../../../src/jobs/outbox'
import {
  buildIntApp,
  cleanupTestData,
  type IntApp,
  registerTenant,
  uniq,
} from '../../support/int-app'

/*
 * la trazabilidad de la Bandeja conserva lo editado y lo eliminado… salvo ante la
 * SUPRESIÓN por Ley 1581: ahí se borra DE VERDAD el texto, el historial de versiones
 * (`message_revisions`) y todos los archivos con sus versiones derivadas (vista previa,
 * miniatura, póster, audio/video web, lo enviado al canal, imagen del enlace), también lo que el
 * equipo le envió. Un archivo reenviado a OTRO cliente es parte de esa otra conversación: no se
 * rompe.
 */

let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
const keys: Record<string, string> = {}

async function store(name: string) {
  const stored = await t.deps.storage.put(
    `${A.tenantId}/whatsapp/${name}-${randomUUID()}.jpg`,
    new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]),
    'image/jpeg',
  )
  keys[name] = t.deps.storage.keyFromUrl(stored.url) ?? ''
  return stored.url
}

const mediaJson = (u: Record<string, string | null>) => ({
  url: u.url,
  mime: 'image/jpeg',
  size: 7,
  name: null,
  width: 10,
  height: 10,
  durationMs: null,
  previewUrl: u.previewUrl ?? null,
  thumbUrl: u.thumbUrl ?? null,
  posterUrl: null,
  playUrl: null,
  sendUrl: u.sendUrl ?? null,
  waveform: null,
  animated: false,
  voice: false,
  caption: 'Mi cédula',
  transcript: null,
  status: 'ready',
})

let leadId = ''
let messageIds: string[] = []

beforeAll(async () => {
  t = await buildIntApp()
  A = await registerTenant(t.app, `Supresión traza ${uniq()}`)
  const mk = async (phone: string) =>
    (
      await A.client.post<LeadDetail>('/v1/leads', {
        phone,
        name: 'Titular',
        dataAuthorization: true,
      })
    ).body.data.id
  leadId = await mk(`+5730077${String(Date.now()).slice(-5)}`)
  const other = await mk(`+5730066${String(Date.now()).slice(-5)}`)
  const conv = async (lead: string) =>
    (
      await t.admin<{ id: string }[]>`
      insert into public.conversations (tenant_id, lead_id) values (${A.tenantId}, ${lead}) returning id`
    )[0]?.id ?? ''
  const c1 = await conv(leadId)
  const c2 = await conv(other)
  const photo = await store('foto')
  const preview = await store('foto-preview')
  const thumb = await store('foto-thumb')
  const out = await store('out')
  const outSend = await store('out-send')
  const link = await store('link')
  const shared = await store('reenviada')
  const rows = await t.admin<{ id: string }[]>`
    insert into public.messages (tenant_id, conversation_id, role, content, kind, media, details)
    values
      (${A.tenantId}, ${c1}, 'user', 'Mi cédula', 'image',
        ${t.admin.json(mediaJson({ url: photo, previewUrl: preview, thumbUrl: thumb }))}, null),
      (${A.tenantId}, ${c1}, 'assistant', 'Te envío el contrato', 'image',
        ${t.admin.json(mediaJson({ url: out, sendUrl: outSend }))}, null),
      (${A.tenantId}, ${c1}, 'user', 'mira https://x.test', 'text', null,
        ${t.admin.json({ linkPreview: { url: 'https://x.test', title: 'x', description: null, siteName: null, imageUrl: link } })}),
      (${A.tenantId}, ${c1}, 'user', 'otra foto', 'image', ${t.admin.json(mediaJson({ url: shared }))}, null)
    returning id`
  messageIds = rows.map((r) => r.id)
  // La misma foto reenviada a OTRO cliente (forward reutiliza la URL).
  await t.admin`insert into public.messages (tenant_id, conversation_id, role, content, kind, media)
    values (${A.tenantId}, ${c2}, 'assistant', 'otra foto', 'image', ${t.admin.json(mediaJson({ url: shared }))})`
  // Historial: editado y borrado por el cliente (el texto anterior es dato personal).
  await t.admin`insert into public.message_revisions (tenant_id, message_id, action, actor, content, via)
    values (${A.tenantId}, ${messageIds[0] ?? ''}, 'edit', 'customer', 'Mi cédula es 1020304050', 'customer'),
           (${A.tenantId}, ${messageIds[0] ?? ''}, 'delete', 'customer', 'Mi cédula', 'customer')`
  await t.admin`update public.messages set deleted_at = now(), deleted_by = 'customer',
    deleted_via = 'customer' where id = ${messageIds[0] ?? ''}`
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('supresión Ley 1581 con trazabilidad', () => {
  it('borra texto, revisiones y archivos con sus derivados; conserva el reenviado a otro cliente', async () => {
    const res = await A.client.post(`/v1/leads/${leadId}/suppress`, { confirmation: 'SUPRIMIR' })
    expect(res.status).toBe(200)
    const [left] = await t.admin<{ msgs: number; revs: number; text: number }[]>`
      select
        (select count(*)::int from public.messages where id = any(${messageIds})) as msgs,
        (select count(*)::int from public.message_revisions where message_id = any(${messageIds})) as revs,
        (select count(*)::int from public.message_revisions where content like '%1020304050%') as text`
    expect(left).toEqual({ msgs: 0, revs: 0, text: 0 })
    const [ev] = await t.admin<{ payload: { files: string[] } }[]>`
      select payload from public.outbox_events
      where tenant_id = ${A.tenantId} and type = 'lead.suppressed'`
    const files = new Set(ev?.payload.files ?? [])
    for (const k of ['foto', 'foto-preview', 'foto-thumb', 'out', 'out-send', 'link']) {
      expect(files.has(keys[k] ?? ''), k).toBe(true)
    }
    expect(files.has(keys.reenviada ?? '')).toBe(false)
    await outboxHandlers['lead.suppressed'](t.deps, A.tenantId, {
      leadId,
      files: [...files],
    })
    expect(await t.deps.storage.stat(keys['foto-preview'] ?? '')).toBeNull()
    expect(await t.deps.storage.stat(keys.reenviada ?? '')).not.toBeNull()
  })
})
