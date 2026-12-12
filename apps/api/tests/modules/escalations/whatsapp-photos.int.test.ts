import { existsSync } from 'node:fs'
import path from 'node:path'
import type { EscalationAttachment, EscalationCreateResult } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createEscalationDedup } from '../../../src/modules/messaging/escalations'
import {
  buildIntApp,
  cleanupTestData,
  type IntApp,
  registerTenant,
  uniq,
} from '../../support/int-app'

/*
 * E-1 (WhatsApp): las fotos que el cliente envía por WhatsApp en la conversación quedan como
 * adjuntos de la escalación, tanto si la crea el asistente (bot-gateway / pipeline, vía
 * `createEscalationDedup`) como si la crea una persona desde el panel con la conversación.
 */

let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>

const PNG = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  ),
)

/** Lead + conversación con fotos del cliente guardadas como lo hace el pipeline de WhatsApp. */
async function seedConversation(tenantId: string, photos: { ageHours: number }[]) {
  const [lead] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name)
    values (${tenantId}, ${`+5730055${String(Math.floor(Math.random() * 1e5)).padStart(5, '0')}`}, 'Cliente Foto')
    returning id`
  const [conv] = await t.admin<{ id: string }[]>`
    insert into public.conversations (tenant_id, lead_id) values (${tenantId}, ${lead?.id ?? ''})
    returning id`
  const urls: string[] = []
  for (const [i, p] of photos.entries()) {
    const key = `${tenantId}/whatsapp/${uniq()}-${i}.png`
    await t.deps.storage.put(key, PNG, 'image/png')
    const url = t.deps.storage.urlFor(key)
    urls.push(url)
    await t.admin`
      insert into public.messages (tenant_id, conversation_id, role, content, media_url, media_type, created_at)
      values (${tenantId}, ${conv?.id ?? ''}, 'user', '[Imagen]', ${url}, 'image',
              now() - make_interval(hours => ${p.ageHours}))`
  }
  await t.admin`
    insert into public.messages (tenant_id, conversation_id, role, content)
    values (${tenantId}, ${conv?.id ?? ''}, 'user', 'Se dañó la puerta, mira las fotos')`
  return { lead: lead?.id ?? '', conv: conv?.id ?? '', urls }
}

const botCtx = (tenantId: string) => ({ tenantId, userId: null, role: 'agent' as const })

beforeAll(async () => {
  t = await buildIntApp()
  A = await registerTenant(t.app, `Fotos ${uniq()}`)
})
afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('E-1: fotos de WhatsApp en la escalación', () => {
  it('el asistente escala: adjunta las fotos recientes del cliente (no las de hace más de 24 h)', async () => {
    const s = await seedConversation(A.tenantId, [
      { ageHours: 30 },
      { ageHours: 2 },
      { ageHours: 1 },
    ])
    const outcome = await t.deps.data.withTenant(botCtx(A.tenantId), (tx) =>
      createEscalationDedup(
        tx,
        A.tenantId,
        { leadId: s.lead, reason: 'maintenance', reasonDetail: 'Puerta dañada' },
        new Date(),
      ),
    )
    expect(outcome.created).toBe(true)
    const list = await A.client.get<{ items: EscalationAttachment[] }>(
      `/v1/escalations/${outcome.escalation.id}/attachments`,
    )
    expect(list.status).toBe(200)
    const urls = list.body.data.items.map((a) => a.fileUrl.split('?')[0])
    expect(urls.sort()).toEqual([s.urls[1], s.urls[2]].sort())
    expect(list.body.data.items.every((a) => a.mimeType === 'image/png')).toBe(true)
    // Privadas: la respuesta las entrega firmadas para quien puede verlas.
    expect(list.body.data.items[0]?.fileUrl).toMatch(/\?/)

    // Nueva foto y el asistente vuelve a escalar lo mismo: se fusiona y agrega SOLO la nueva.
    const key = `${A.tenantId}/whatsapp/${uniq()}-nueva.png`
    await t.deps.storage.put(key, PNG, 'image/png')
    const newUrl = t.deps.storage.urlFor(key)
    await t.admin`
      insert into public.messages (tenant_id, conversation_id, role, content, media_url, media_type)
      values (${A.tenantId}, ${s.conv}, 'user', '[Imagen]', ${newUrl}, 'image')`
    const again = await t.deps.data.withTenant(botCtx(A.tenantId), (tx) =>
      createEscalationDedup(tx, A.tenantId, { leadId: s.lead, reason: 'maintenance' }, new Date()),
    )
    expect(again.created).toBe(false)
    const after = await A.client.get<{ items: EscalationAttachment[] }>(
      `/v1/escalations/${outcome.escalation.id}/attachments`,
    )
    const afterUrls = after.body.data.items.map((a) => a.fileUrl.split('?')[0] ?? '')
    expect(afterUrls.sort()).toEqual([s.urls[1], s.urls[2], newUrl].sort())

    // Quitar el adjunto NO borra la foto del chat (sigue en la conversación).
    const first = after.body.data.items.find((a) => a.fileUrl.startsWith(s.urls[1] ?? '-'))
    const del = await A.client.del(
      `/v1/escalations/${outcome.escalation.id}/attachments/${first?.id}`,
    )
    expect(del.status).toBe(200)
    const file = path.join(t.storageRoot, (s.urls[1] ?? '').replace('/media/', ''))
    expect(existsSync(file)).toBe(true)
  })

  it('creada desde el panel con la conversación: también adjunta las fotos', async () => {
    const s = await seedConversation(A.tenantId, [{ ageHours: 3 }])
    const res = await A.client.post<EscalationCreateResult>('/v1/escalations', {
      leadId: s.lead,
      conversationId: s.conv,
      reason: 'El cliente reporta humedad en la pared',
      problemCategory: 'estructura',
    })
    expect(res.status).toBe(201)
    const list = await A.client.get<{ items: EscalationAttachment[] }>(
      `/v1/escalations/${res.body.data.id}/attachments`,
    )
    expect(list.body.data.items.map((a) => a.fileUrl.split('?')[0])).toEqual(s.urls)
  })

  it('sin fotos en la conversación no agrega nada', async () => {
    const s = await seedConversation(A.tenantId, [])
    const outcome = await t.deps.data.withTenant(botCtx(A.tenantId), (tx) =>
      createEscalationDedup(tx, A.tenantId, { leadId: s.lead, reason: 'complaint' }, new Date()),
    )
    const list = await A.client.get<{ items: EscalationAttachment[] }>(
      `/v1/escalations/${outcome.escalation.id}/attachments`,
    )
    expect(list.body.data.items).toEqual([])
  })
})
