import { maskPhone } from '@inmobiliaria/contracts'
import { and, asc, eq, like, sql } from 'drizzle-orm'
import { copilotActions, copilotMembers, copilotMessages, copilotVoiceCalls } from '../../db/schema'
import type { VoicePostCall } from '../../integrations/voice/types'
import { auditSystem } from '../../lib/audit'
import { directChatKey, type MemberRow } from '../copilot/gate'
import { closeProposal } from '../copilot/proposals'
import { replyInChat } from '../copilot/store'
import { openCall, timezoneOf, type VoiceDeps } from './calls'
import { copilotLine } from './turn'
import { durationText, monthUsage, type VoiceCallRow, type VoiceSettingsRow } from './usage'
import { redactPin } from './voice-text'

/*
 * AL COLGAR (webhook post-llamada de ElevenLabs, firmado): la llamada se cierra con su
 * duración y la transcripción (PIN tachado); lo que quedó SIN confirmar se cancela («la llamada
 * terminó»: un SÍ por WhatsApp después no lo aplica) y la persona recibe por WhatsApp el RESUMEN de
 * lo que consultó y lo que cambió, con los minutos del mes. Idempotente: un reintento del webhook
 * no reenvía el resumen.
 */

const clip = (t: string, n = 160) => {
  const one = t.replace(/[*_~]/g, '').replace(/\s+/g, ' ').trim()
  return one.length > n ? `${one.slice(0, n - 1)}…` : one
}

const firstLine = (summary: unknown) =>
  typeof summary === 'string' ? clip(summary.split('\n').find((l) => l.trim()) ?? '') : ''

/** Propuestas que nacieron en ESA llamada (su pedido es `llamada:<id>:<n>`). */
const ofCall = (call: VoiceCallRow) =>
  sql`${copilotActions.payload}->>'requestId' like ${`llamada:${call.id}:%`}`

/** Lo que pasó en la llamada (de la bitácora del copiloto y sus propuestas). */
async function whatHappened(deps: VoiceDeps, call: VoiceCallRow, memberId: string) {
  const chat = directChatKey(memberId)
  return deps.data.withSystem(
    async (tx) => ({
      asked: await tx
        .select({ text: copilotMessages.text })
        .from(copilotMessages)
        .where(
          and(
            eq(copilotMessages.tenantId, call.tenantId),
            eq(copilotMessages.chat, chat),
            eq(copilotMessages.direction, 'in'),
            like(copilotMessages.providerMessageId, `llamada:${call.id}:%`),
          ),
        )
        .orderBy(asc(copilotMessages.createdAt)),
      proposals: await tx
        .select()
        .from(copilotActions)
        .where(
          and(
            eq(copilotActions.tenantId, call.tenantId),
            eq(copilotActions.chat, chat),
            eq(copilotActions.memberId, memberId),
            ofCall(call),
          ),
        )
        .orderBy(asc(copilotActions.createdAt)),
    }),
    { readOnly: true },
  )
}

const YES_NO = /^[¡!]*(s[ií]+|confirmo|no+|cancela(r)?)[\s.!]*$/i

export async function summaryText(
  deps: VoiceDeps,
  s: VoiceSettingsRow,
  call: VoiceCallRow,
  member: MemberRow,
  now: Date,
): Promise<string> {
  const { asked, proposals } = await whatHappened(deps, call, member.id)
  const requests = asked.map((a) => a.text ?? '').filter((t) => t && !YES_NO.test(t))
  const done = proposals.filter((p) => p.status === 'applied')
  const notDone = proposals.filter((p) => ['cancelled', 'expired', 'failed'].includes(p.status))
  const secs = call.durationSecs ?? Math.round((now.getTime() - call.startedAt.getTime()) / 1000)
  const { timezone } = await timezoneOf(deps, s.tenantId)
  const usage = await deps.data.withSystem(
    (tx) =>
      monthUsage(tx, { tenantId: s.tenantId, timezone, now, maxCallMinutes: s.maxCallMinutes }),
    { readOnly: true },
  )
  const out = [`📞 *Resumen de tu llamada al copiloto* (${durationText(secs)})`]
  out.push(
    requests.length
      ? `Pediste:\n${requests.map((t) => `• ${clip(t)}`).join('\n')}`
      : 'No pediste nada en la llamada.',
  )
  if (done.length) {
    out.push(
      `Cambios hechos:\n${done.map((p) => `• ✅ ${firstLine((p.payload as { summary?: unknown }).summary)}`).join('\n')}`,
    )
  } else out.push('No se hizo ningún cambio.')
  if (notDone.length) {
    out.push(
      `Sin hacer:\n${notDone.map((p) => `• ${firstLine((p.payload as { summary?: unknown }).summary)} (${clip(p.result ?? 'no se confirmó', 60)})`).join('\n')}`,
    )
  }
  out.push(
    `Llamadas este mes: ${Math.ceil(usage.usedSeconds / 60)} de ${s.monthlyMinutes} minutos.`,
  )
  return out.join('\n\n')
}

/** Cancela lo que quedó pendiente de ESA llamada (un SÍ por WhatsApp ya no lo aplica). */
async function cancelPending(deps: VoiceDeps, call: VoiceCallRow, memberId: string, now: Date) {
  const pending = await deps.data.withSystem(
    (tx) =>
      tx
        .select({ id: copilotActions.id })
        .from(copilotActions)
        .where(
          and(
            eq(copilotActions.tenantId, call.tenantId),
            eq(copilotActions.chat, directChatKey(memberId)),
            eq(copilotActions.memberId, memberId),
            eq(copilotActions.status, 'pending'),
            ofCall(call),
          ),
        ),
    { readOnly: true },
  )
  for (const p of pending) {
    await closeProposal(deps, p.id, 'cancelled', 'la llamada terminó sin confirmar', now)
  }
}

/** Cierra la llamada y manda el resumen (una vez). */
export async function finishCall(
  deps: VoiceDeps,
  s: VoiceSettingsRow,
  call: VoiceCallRow,
  ev: Pick<VoicePostCall, 'durationSecs' | 'transcript'>,
  now: Date,
) {
  const transcript = ev.transcript.length
    ? ev.transcript.map((t) => ({
        role: t.role === 'person' ? 'person' : 'copilot',
        text: redactPin(t.text).slice(0, 2000),
      }))
    : null
  const durationSecs =
    ev.durationSecs ?? Math.max(0, Math.round((now.getTime() - call.startedAt.getTime()) / 1000))
  const [closed] = await deps.data.withSystem((tx) =>
    tx
      .update(copilotVoiceCalls)
      .set({
        status: call.status === 'rejected' ? 'rejected' : 'ended',
        endedAt: call.endedAt ?? now,
        durationSecs: Math.round(durationSecs),
        ...(transcript ? { transcript } : {}),
      })
      .where(eq(copilotVoiceCalls.id, call.id))
      .returning(),
  )
  if (!closed) return
  if (call.memberId) await cancelPending(deps, call, call.memberId, now)
  await deps.data.withSystem((tx) =>
    auditSystem(tx, {
      tenantId: s.tenantId,
      action: 'copilot_voice.call_ended',
      entity: 'copilot_voice_call',
      entityId: call.id,
      diff: { status: closed.status, seconds: closed.durationSecs, requests: closed.requests },
    }),
  )
  if (!call.memberId || !closed.pinVerifiedAt || closed.summarySentAt) return
  const memberId = call.memberId
  const [people] = await deps.data.withSystem(
    (tx) => tx.select().from(copilotMembers).where(eq(copilotMembers.id, memberId)),
    { readOnly: true },
  )
  if (!people?.phone) return
  const line = await copilotLine(deps, s.tenantId)
  if (!line) return
  const text = await summaryText(deps, s, closed, people, now)
  await replyInChat(deps, line, {
    tenantId: s.tenantId,
    chat: { chat: directChatKey(people.id), group: false },
    to: people.phone,
    text,
    member: people,
  })
  await deps.data.withSystem((tx) =>
    tx
      .update(copilotVoiceCalls)
      .set({ summarySentAt: now })
      .where(eq(copilotVoiceCalls.id, call.id)),
  )
}

/** Webhook post-llamada: la llamada de esa conversación (o una nueva si nunca usó herramientas). */
export async function handlePostCall(
  deps: VoiceDeps,
  s: VoiceSettingsRow,
  ev: VoicePostCall,
  now: Date,
): Promise<'done' | 'ignored'> {
  if (ev.kind === 'other' || !ev.conversationId) return 'ignored'
  if (s.agentId && ev.agentId && ev.agentId !== s.agentId) return 'ignored'
  const started = ev.startedAt ?? now
  const { call } = await openCall(deps, s, {
    conversationId: ev.conversationId,
    callerId: ev.callerId,
    now: started,
  })
  await finishCall(deps, s, call, ev, now)
  return 'done'
}

/** Aviso por WhatsApp a la persona cuando su PIN se bloquea (alguien lo intentó con su número). */
export async function warnPinLocked(deps: VoiceDeps, member: MemberRow) {
  const line = await copilotLine(deps, member.tenantId)
  if (!line || !member.phone) return
  await replyInChat(deps, line, {
    tenantId: member.tenantId,
    chat: { chat: directChatKey(member.id), group: false },
    to: member.phone,
    text: `🔒 Se equivocaron 3 veces con tu PIN en una llamada al copiloto desde tu número (${maskPhone(member.phone)}). Bloqueé las llamadas por 15 minutos. Si no fuiste tú, avísale al administrador.`,
    member,
  })
}
