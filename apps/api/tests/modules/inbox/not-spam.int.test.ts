import {
  type InboxCounts,
  type InboxPage,
  inboxItemSchema,
  type ReleaseConversationResult,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  buildTestApp,
  connectDefaultChannel,
  type TestApp,
} from '../../../src/integrations/testing'
import { type Client, cleanupTestData, type IntApp, registerTenant } from '../../support/int-app'
import { addMember } from '../users/team.test-helper'
import { seedConversation } from './inbox.test-helper'

/*
 * Bandeja › «Spam»: las conversaciones que el Empleado IA dejó de atender por spam salen
 * de «Todas» (y de los demás chips) y se ven con su filtro, con el motivo; «No es spam» las
 * reactiva (nota interna, auditoría, `spam_cleared_at`), igual que devolverlas al asistente.
 * Permisos: `conversations:write` (solo lectura → 403); de otra inmobiliaria → 404.
 */

let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let reader: { client: Client; id: string }

async function seedSpam(tenantId: string, name = 'Promo Seguidores') {
  const s = await seedConversation(t, tenantId, { name, text: 'Vendo seguidores reales' })
  await t.admin`update public.conversations set bot_paused = true, bot_paused_reason = 'spam',
    bot_paused_at = now(), context = ${t.admin.json({
      spam: {
        active: true,
        category: 'promotion',
        detail: 'vende seguidores o likes',
        source: 'detector',
        at: new Date().toISOString(),
        cleared_at: null,
        cleared_by: null,
      },
    })} where id = ${s.convId}`
  await t.admin`update public.leads set spam_at = now() where id = ${s.leadId}`
  return s
}

const ids = (p: InboxPage) => p.items.map((i) => i.conversationId)

beforeAll(async () => {
  t = await buildTestApp()
  A = await registerTenant(t.app, 'Bandeja Spam A')
  B = await registerTenant(t.app, 'Bandeja Spam B')
  await connectDefaultChannel(t, A.tenantId)
  reader = await addMember(t as unknown as IntApp, A.client, 'read_only', 'Rita Lectura')
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('Bandeja › Spam', () => {
  it('fuera de «Todas» y «En pausa»; visibles con el filtro (con el motivo) y al buscar', async () => {
    const spam = await seedSpam(A.tenantId)
    const normal = await seedConversation(t, A.tenantId, { name: 'Cliente Normal' })
    const all = (await A.client.get<InboxPage>('/v1/inbox')).body.data
    expect(ids(all)).toContain(normal.convId)
    expect(ids(all)).not.toContain(spam.convId)
    const paused = (await A.client.get<InboxPage>('/v1/inbox?bot=paused')).body.data
    expect(ids(paused)).not.toContain(spam.convId)
    const only = (await A.client.get<InboxPage>('/v1/inbox?spam=true')).body.data
    expect(ids(only)).toEqual([spam.convId])
    expect(inboxItemSchema.parse(only.items[0]).spam).toMatchObject({
      category: 'promotion',
      detail: 'vende seguidores o likes',
      source: 'detector',
    })
    const found = (await A.client.get<InboxPage>('/v1/inbox?q=Promo')).body.data
    expect(ids(found)).toContain(spam.convId)
    const counts = (await A.client.get<InboxCounts>('/v1/inbox/counts')).body.data
    expect(counts.spam).toBeGreaterThanOrEqual(1)
  })

  it('«No es spam» reactiva, deja nota y auditoría, y no vuelve a marcarlo solo', async () => {
    const spam = await seedSpam(A.tenantId, 'Falso Positivo')
    const r = await A.client.post<ReleaseConversationResult>(
      `/v1/conversations/${spam.convId}/not-spam`,
    )
    expect(r.status).toBe(200)
    expect(r.body.data).toMatchObject({ botPaused: false, spam: null })
    expect(r.body.data.assistantResume.action).toBe('reply')
    const [lead] = await t.admin<{ spam_at: Date | null; spam_cleared_at: Date | null }[]>`
      select spam_at, spam_cleared_at from public.leads where id = ${spam.leadId}`
    expect(lead?.spam_at).toBeNull()
    expect(lead?.spam_cleared_at).not.toBeNull()
    const notes = await t.admin<{ content: string }[]>`
      select content from public.messages where conversation_id = ${spam.convId} and role = 'system'`
    expect(notes.map((n) => n.content).join(' ')).toMatch(/indicó que NO es spam/)
    const audit = await t.admin<{ diff: Record<string, unknown> }[]>`
      select diff from public.audit_log where tenant_id = ${A.tenantId}
        and action = 'conversation.spam_cleared' and entity_id = ${spam.convId}`
    expect(audit).toHaveLength(1)
    expect(audit[0]?.diff).toMatchObject({ category: 'promotion', source: 'detector' })
    // Ya no está marcada: otra vez → 409 (sin filtrar nada).
    const again = await A.client.post(`/v1/conversations/${spam.convId}/not-spam`)
    expect(again.status).toBe(409)
  })

  it('devolver al Empleado IA un chat en spam («Devolver al asistente») = «No es spam»', async () => {
    const spam = await seedSpam(A.tenantId, 'Devuelto')
    const r = await A.client.post(`/v1/conversations/${spam.convId}/release`)
    expect(r.status).toBe(200)
    const [lead] = await t.admin<{ spam_at: Date | null; spam_cleared_at: Date | null }[]>`
      select spam_at, spam_cleared_at from public.leads where id = ${spam.leadId}`
    expect(lead?.spam_at).toBeNull()
    expect(lead?.spam_cleared_at).not.toBeNull()
  })

  it('solo lectura → 403 (y nada cambia); otra inmobiliaria → 404 como inexistente', async () => {
    const spam = await seedSpam(A.tenantId, 'Protegido')
    const ro = await reader.client.post(`/v1/conversations/${spam.convId}/not-spam`)
    expect(ro.status).toBe(403)
    const other = await B.client.post(`/v1/conversations/${spam.convId}/not-spam`)
    expect(other.status).toBe(404)
    const missing = await B.client.post(
      '/v1/conversations/00000000-0000-4000-8000-000000000000/not-spam',
    )
    expect(missing.status).toBe(404)
    expect(other.body).toEqual(missing.body)
    const [c] = await t.admin<{ bot_paused_reason: string | null }[]>`
      select bot_paused_reason from public.conversations where id = ${spam.convId}`
    expect(c?.bot_paused_reason).toBe('spam')
  })
})
