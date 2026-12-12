import type { AiAlertTarget, CopilotMember } from '@inmobiliaria/contracts'
import type { CopilotRunRequest, CopilotRunResult } from '../../src/integrations/ai/copilot'
import type { HttpFetch } from '../../src/integrations/http'
import { JOB_NAMES } from '../../src/integrations/runtime'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeAi,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../src/integrations/testing'
import type { InboundMessage } from '../../src/integrations/whatsapp'
import { serializeInbound } from '../../src/modules/messaging/pipeline'
import { type Client, registerTenant } from './int-app'

/*
 * Banco de pruebas del copiloto del equipo: dos inmobiliarias con su línea por QR, su grupo
 * registrado con el tema «copilot», personas autorizadas y una IA falsa del copiloto que responde lo
 * que cada prueba indique (`copilot.reply`) y registra cada llamada (`copilot.runs`). Números, LID e
 * ids de grupo ficticios.
 */

export const LINE_A = '+573000000101'
export const LINE_B = '+573000000202'
export const GROUP_A = '120363000000000501@g.us'
export const GROUP_B = '120363000000000502@g.us'
export const LAURA = '+573001110001'
export const ANA = '+573001110002'
export const STRANGER = '+573009990003'

export type CopilotReply = (req: CopilotRunRequest) => Partial<CopilotRunResult> | Error

/** variables de entorno y HTTP simulado (SearXNG) para el banco; sin nada, los de siempre. */
export async function copilotBench(opts: { env?: Record<string, string>; fetch?: HttpFetch } = {}) {
  const provider = fakeProvider('evolution')
  const downloads: string[] = []
  const download = provider.provider.downloadMedia.bind(provider.provider)
  provider.provider.downloadMedia = async (ref) => {
    downloads.push(ref.id)
    return download(ref)
  }
  const ai = fakeAi()
  const copilot = {
    runs: [] as CopilotRunRequest[],
    reply: (() => ({ intent: 'answer', text: 'Hola' })) as CopilotReply,
  }
  ai.ai.runCopilot = async (req) => {
    copilot.runs.push(req)
    const r = copilot.reply(req)
    if (r instanceof Error) throw r
    return {
      intent: null,
      text: null,
      property: null,
      lead: null,
      ops: [],
      rejected_fields: [],
      fallback: false,
      usage: { tokens_in: 10, tokens_out: 5, model: 'fake' },
      ...r,
    }
  }
  const clock = testClock()
  const t: TestApp = await buildTestApp({ provider, ai, clock, ...opts })
  const A = await tenantWithGroup(t, 'Copiloto A', LINE_A, GROUP_A)
  const B = await tenantWithGroup(t, 'Copiloto B', LINE_B, GROUP_B)
  let seq = 0

  /** Mensaje de un grupo (o directo) que entra por la línea de la inmobiliaria. */
  function msg(
    tenant: typeof A,
    o: Partial<InboundMessage> & { phone?: string | null; lid?: string | null } = {},
  ): InboundMessage {
    seq++
    const { phone = LAURA, lid = null, ...rest } = o
    const group = rest.isGroup ?? true
    return {
      tenantId: tenant.tenantId,
      channelId: tenant.channelId,
      provider: 'evolution',
      from: phone ?? `${lid}@lid`,
      waIdentity: { phone, lid, bsuid: null },
      replyTo: group ? tenant.group : (phone ?? `${lid}@lid`),
      messageId: `CP-${seq}-${Date.now()}`,
      type: 'text',
      text: 'hola',
      mediaRef: null,
      fromMe: false,
      isGroup: group,
      buttonPayload: null,
      senderName: 'Persona del equipo',
      timestamp: new Date(),
      ...rest,
    }
  }

  /** Mención a la línea (como la trae Evolution: `mentionedJid` + `@<dígitos>` en el texto). */
  const mention = (
    tenant: typeof A,
    text: string,
    o: Partial<InboundMessage> & { phone?: string | null; lid?: string | null } = {},
  ) =>
    msg(tenant, {
      text: `@${tenant.line.slice(1)} ${text}`,
      mentions: [`${tenant.line.slice(1)}@s.whatsapp.net`],
      ...o,
    })

  async function receive(m: InboundMessage) {
    await t.deps.integrations.queue.send(JOB_NAMES.inbound, { ...serializeInbound(m) })
    await t.queue.runAll((n) => n === JOB_NAMES.inbound)
  }

  /**
   * SÍ citando el resumen pendiente de esa persona (auditoría A2: en un grupo el SÍ va ligado al
   * resumen). Sin propuesta pendiente con resumen, una mención suelta.
   */
  async function yes(tenant: typeof A, o: { phone?: string; text?: string } = {}) {
    const phone = o.phone ?? LAURA
    const [p] = await t.admin<{ summary_message_id: string | null }[]>`
      select a.summary_message_id from public.copilot_actions a
      join public.copilot_members m on m.id = a.member_id
      where a.tenant_id = ${tenant.tenantId} and m.phone = ${phone} and a.status = 'pending'
      order by a.updated_at desc limit 1`
    const text = o.text ?? 'sí'
    await receive(
      p?.summary_message_id
        ? msg(tenant, { phone, text, quotedId: p.summary_message_id })
        : mention(tenant, text, { phone }),
    )
  }

  /** Lo que el copiloto respondió en un chat (texto), en orden. */
  const said = (to: string) =>
    provider.sent.filter((s) => s.kind === 'text' && s.to === to).map((s) => s.text ?? '')

  return { t, provider, downloads, ai, copilot, clock, A, B, msg, mention, receive, said, yes }
}

async function tenantWithGroup(t: TestApp, name: string, line: string, group: string) {
  const reg = await registerTenant(t.app, name)
  const channelId = await connectDefaultChannel(t, reg.tenantId)
  await t.admin`update public.whatsapp_channels set phone_number = ${line} where id = ${channelId}`
  // aquí se prueba el COPILOTO; los grupos en la Bandeja (que guardan y descargan todo lo del
  // grupo) se prueban encendidos en `tests/modules/inbox-groups/`.
  await t.admin`update public.tenants set settings = settings
    || jsonb_build_object('inbox', coalesce(settings->'inbox', '{}'::jsonb) || '{"show_groups": false}'::jsonb)
    where id = ${reg.tenantId}`
  const target = await reg.client.post<AiAlertTarget>('/v1/tenant/ai-alerts/targets', {
    kind: 'group',
    value: group,
    label: 'Equipo',
    topics: ['copilot'],
  })
  if (target.status !== 201) throw new Error(JSON.stringify(target.body))
  return { ...reg, channelId, line, group, target: target.body.data }
}

export async function addMember(
  client: Client,
  body: {
    name: string
    phone?: string | null
    lid?: string | null
    canEdit?: boolean
    status?: string
    userId?: string
  },
) {
  const res = await client.post<CopilotMember>('/v1/tenant/copilot/members', body)
  if (res.status !== 201) throw new Error(JSON.stringify(res.body))
  // al crear no se guarda el LID (se conecta con el código); en las pruebas, «ya conectada».
  if (!body.lid) return res.body.data
  const upd = await client.patch<CopilotMember>(`/v1/tenant/copilot/members/${res.body.data.id}`, {
    lid: body.lid,
  })
  if (upd.status !== 200) throw new Error(JSON.stringify(upd.body))
  return upd.body.data
}

export type CopilotBench = Awaited<ReturnType<typeof copilotBench>>
