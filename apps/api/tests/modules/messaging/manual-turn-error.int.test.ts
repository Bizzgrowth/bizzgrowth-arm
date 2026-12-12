import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  buildTestApp,
  connectDefaultChannel,
  type TestApp,
} from '../../../src/integrations/testing'
import { type Client, cleanupTestData, type IntApp, registerTenant } from '../../support/int-app'
import { seedConversation } from '../inbox/inbox.test-helper'
import { addMember } from '../users/team.test-helper'

/*
 * (c) — si el turno manual revienta, el error NO se traga: queda en el log (con referencia
 * corta, conversación y tenant), en el monitor, y el usuario recibe «La IA no respondió: error
 * interno (ref. xxxxxxxx).».
 */

vi.mock('../../../src/modules/messaging/pipeline/reply', () => ({
  processReply: vi.fn(async () => {
    throw new Error('boom interno')
  }),
}))

let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let agent: Client

beforeAll(async () => {
  t = await buildTestApp()
  A = await registerTenant(t.app, 'Error en el turno manual')
  agent = (await addMember(t as unknown as IntApp, A.client, 'agent', 'Ana Asesora')).client
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('(c): el error del turno manual no vuela', () => {
  it('502 con referencia, log de error y paso en el monitor', async () => {
    const channelId = await connectDefaultChannel(t, A.tenantId)
    const { convId } = await seedConversation(t, A.tenantId, { channelId })
    await t.admin`insert into public.conversation_context (conversation_id, tenant_id, last_processed_at)
      values (${convId}, ${A.tenantId}, now() + interval '1 minute')
      on conflict (conversation_id) do update set last_processed_at = now() + interval '1 minute'`
    const spy = vi.spyOn(t.deps.logger, 'error')
    const res = await agent.post<unknown>(`/v1/conversations/${convId}/ai-reply`)
    expect(res.status).toBe(502)
    const message = JSON.stringify(res.body)
    const ref = /ref\. ([0-9a-f]{8})\)/.exec(message)?.[1]
    expect(message).toContain('La IA no respondió: error interno')
    expect(ref).toBeTruthy()
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({ ref, conversationId: convId, tenantId: A.tenantId }),
      expect.any(String),
    )
    const [step] = await t.admin<{ status: string; details: { ref?: string } }[]>`
      select status, details from public.monitor_process_logs
      where tenant_id = ${A.tenantId} and step = 'ai_failure' order by logged_at desc limit 1`
    expect(step).toMatchObject({ status: 'error', details: { ref } })
  })
})
