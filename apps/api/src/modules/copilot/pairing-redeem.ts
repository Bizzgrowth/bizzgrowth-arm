import { COPILOT_PAIRING_LIMITS, maskPhone } from '@inmobiliaria/contracts'
import { and, count, eq, gt, gte, ne, or } from 'drizzle-orm'
import { copilotMembers, copilotMessages, copilotPairingCodes } from '../../db/schema'
import { digits } from '../../integrations/whatsapp/phone'
import { auditSystem } from '../../lib/audit'
import { firstDelivery } from '../messaging/pipeline/inbound-media'
import type { InboundJob, PipelineDeps } from '../messaging/pipeline/shared'
import { jobIdentity } from '../messaging/pipeline/shared'
import { logStep } from '../messaging/store'
import type { ResolvedChannel } from '../whatsapp/channels'
import {
  addressedToLine,
  copilotChatOf,
  copilotEnabled,
  directChatKey,
  type MemberRow,
  maskChat,
} from './gate'
import { helpFor } from './help'
import { pairingHash } from './pairing'
import { replyInChat } from './store'

/*
 * CANJE DEL CÓDIGO DE VINCULACIÓN, el PRIMER filtro del copiloto (antes del resto y antes
 * del camino de clientes). «COPILOTO 482913» en chat directo a la línea, o en un grupo destino
 * copiloto mencionando o respondiendo a la línea:
 *   - código vigente de ESTA inmobiliaria (la del canal) → anota el LID (y el celular si vino) en
 *     esa persona, marca el código usado y responde «Listo, <nombre>: ya te reconozco» + la ayuda;
 *   - inválido, vencido, usado o de otra inmobiliaria → «Ese código no es válido o ya venció…»;
 *   - celular distinto al de la persona → rechazo (y el código queda invalidado);
 *   - LID o celular que ya tiene OTRA persona de la lista → rechazo, no vincula.
 * Antifuerza bruta: 5 fallos por remitente y 20 por inmobiliaria por hora; pasado el límite se
 * ignora en silencio (queda en el monitor). El mensaje NUNCA crea lead ni chat, no pasa a la IA y
 * su texto no se guarda en ninguna parte (los fallos guardan solo quién fue, sin texto). Con el
 * copiloto de la inmobiliaria APAGADO (interruptor general) se ignora en silencio.
 */

type Deps = PipelineDeps
type Chat = { chat: string; group: boolean }

const INVALID = 'Ese código no es válido o ya venció. Pide uno nuevo en la plataforma.'
const PHONE_MISMATCH =
  'Este código no corresponde a este WhatsApp. Envíalo desde el celular registrado de la persona o pide uno nuevo en la plataforma.'
const TAKEN =
  'Este WhatsApp ya está conectado a otra persona de la lista del copiloto. Pide al administrador que lo revise en la plataforma.'
const EXCLUDED =
  'Esa persona no está autorizada en el copiloto. Pide al administrador que la vuelva a autorizar.'

const MENTION = /@\d{5,25}\b/g

/** El código de «COPILOTO 482913» (mayúsculas/minúsculas y espacios tolerantes) o null. */
export function pairingCodeOf(text: string | null | undefined): string | null {
  const clean = (text ?? '')
    .replace(MENTION, ' ')
    .replace(/[*_~​-‏⁠﻿]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  const m = /^copiloto\s*:?\s*((?:\d\s?){6})$/iu.exec(clean)
  return m?.[1] ? m[1].replace(/\s/g, '') : null
}

const isUnique = (err: unknown) =>
  typeof err === 'object' && err !== null && (err as { code?: string }).code === '23505'

/** ¿El mensaje es un código de vinculación? Si lo es, lo atiende y devuelve true. */
export async function handlePairing(
  deps: Deps,
  channel: ResolvedChannel | null,
  job: InboundJob,
): Promise<boolean> {
  if (job.fromMe) return false
  const code = pairingCodeOf(job.text)
  if (!code) return false
  const id = jobIdentity(job)
  let chat: Chat
  if (job.isGroup) {
    // En un grupo solo vale en un destino copiloto y hablándole a la línea.
    const target = await copilotChatOf(deps, job)
    if (!target || !(await addressedToLine(deps, target, job))) return false
    chat = { chat: target.chat, group: true }
  } else {
    const key = id.phone ?? (id.lid ? `lid:${id.lid}` : null)
    // Clave del remitente solo para contar sus intentos; si vincula, el chat pasa a ser el suyo.
    if (!key) return false
    chat = { chat: key, group: false }
  }
  if (!(await firstDelivery(deps, job))) return true
  const monitor = {
    chat: chat.group ? maskChat(chat.chat) : null,
    sender: id.phone ? maskPhone(id.phone) : id.lid ? 'LID' : null,
  }
  const off = !(await copilotEnabled(deps, job.tenantId))
  if (off || channel?.row.provider !== 'evolution') {
    const reason = off ? 'copilot_off' : 'channel_not_qr'
    await logStep(deps, {
      tenantId: job.tenantId,
      step: 'copilot_ignored',
      status: 'skipped',
      details: { reason, code: `pairing_${reason}`, ...monitor },
    })
    return true
  }
  const now = deps.integrations.clock.now()
  const ctx: RedeemCtx = { deps, channel, job, chat, id, now, monitor }
  if (await overLimit(ctx)) {
    await logStep(deps, {
      tenantId: job.tenantId,
      step: 'copilot_ignored',
      status: 'skipped',
      details: { reason: 'pairing_rate_limited', code: 'pairing_rate_limited', ...monitor },
    })
    return true
  }
  await redeem(ctx, code)
  return true
}

interface RedeemCtx {
  deps: Deps
  channel: ResolvedChannel
  job: InboundJob
  chat: Chat
  id: ReturnType<typeof jobIdentity>
  now: Date
  monitor: Record<string, string | null>
}

const sameSender = (id: RedeemCtx['id']) =>
  or(
    ...(id.phone ? [eq(copilotMessages.senderPhone, id.phone)] : []),
    ...(id.lid ? [eq(copilotMessages.senderLid, id.lid)] : []),
  )

/** ¿Pasó el tope de intentos FALLIDOS de la última hora (por remitente o por inmobiliaria)? */
async function overLimit(c: RedeemCtx): Promise<boolean> {
  const since = new Date(c.now.getTime() - 3_600_000)
  const base = and(
    eq(copilotMessages.tenantId, c.job.tenantId),
    eq(copilotMessages.reason, 'pairing_failed'),
    gte(copilotMessages.createdAt, since),
  )
  const [bySender, byTenant] = await c.deps.data.withSystem(
    (tx) =>
      Promise.all([
        tx
          .select({ n: count() })
          .from(copilotMessages)
          .where(and(base, sameSender(c.id))),
        tx.select({ n: count() }).from(copilotMessages).where(base),
      ]),
    { readOnly: true },
  )
  return (
    (bySender[0]?.n ?? 0) >= COPILOT_PAIRING_LIMITS.perSenderPerHour ||
    (byTenant[0]?.n ?? 0) >= COPILOT_PAIRING_LIMITS.perTenantPerHour
  )
}

/** Intento fallido: cuenta para el límite (quién fue, SIN texto), monitor con código y respuesta. */
async function fail(c: RedeemCtx, code: string, message: string) {
  await c.deps.data.withSystem((tx) =>
    tx.insert(copilotMessages).values({
      tenantId: c.job.tenantId,
      chat: c.chat.chat,
      direction: 'in',
      senderPhone: c.id.phone,
      senderLid: c.id.lid,
      senderName: c.job.senderName?.slice(0, 80) ?? null,
      status: 'ignored',
      reason: 'pairing_failed',
      createdAt: c.now,
    }),
  )
  c.deps.logger.warn({ copilot: true, code, tenantId: c.job.tenantId }, 'copiloto: vinculación')
  await logStep(c.deps, {
    tenantId: c.job.tenantId,
    step: 'copilot_error',
    status: 'error',
    details: { code, stage: 'pairing', ...c.monitor },
  })
  await say(c, message)
}

const say = (c: RedeemCtx, text: string) =>
  replyInChat(c.deps, c.channel, {
    tenantId: c.job.tenantId,
    chat: c.chat,
    to: c.job.replyTo,
    text,
  })

const revoke = (c: RedeemCtx, codeId: string) =>
  c.deps.data.withSystem((tx) =>
    tx
      .update(copilotPairingCodes)
      .set({ status: 'revoked' })
      .where(and(eq(copilotPairingCodes.id, codeId), eq(copilotPairingCodes.status, 'pending'))),
  )

async function redeem(c: RedeemCtx, code: string) {
  const tenantId = c.job.tenantId
  const hash = pairingHash(c.deps.env.BETTER_AUTH_SECRET, tenantId, code)
  const [found] = await c.deps.data.withSystem(
    (tx) =>
      tx
        .select({ codeId: copilotPairingCodes.id, member: copilotMembers })
        .from(copilotPairingCodes)
        .innerJoin(copilotMembers, eq(copilotMembers.id, copilotPairingCodes.memberId))
        .where(
          and(
            eq(copilotPairingCodes.tenantId, tenantId),
            eq(copilotMembers.tenantId, tenantId),
            eq(copilotPairingCodes.codeHash, hash),
            eq(copilotPairingCodes.status, 'pending'),
            gt(copilotPairingCodes.expiresAt, c.now),
          ),
        )
        .limit(1),
    { readOnly: true },
  )
  if (!found || (!c.id.lid && !c.id.phone)) return fail(c, 'pairing_invalid', INVALID)
  const m = found.member
  if (m.status !== 'authorized') {
    await revoke(c, found.codeId)
    return fail(c, 'pairing_member_excluded', EXCLUDED)
  }
  if (c.id.phone && m.phone && digits(c.id.phone) !== digits(m.phone)) {
    // El código llegó desde OTRO celular: se invalida (pudo filtrarse).
    await revoke(c, found.codeId)
    return fail(c, 'pairing_phone_mismatch', PHONE_MISMATCH)
  }
  if (await takenByOther(c, m)) return fail(c, 'pairing_taken', TAKEN)
  let paired: MemberRow | null
  try {
    paired = await link(c, found.codeId, m)
  } catch (err) {
    if (isUnique(err)) return fail(c, 'pairing_taken', TAKEN)
    throw err
  }
  if (!paired) return fail(c, 'pairing_invalid', INVALID)
  await logStep(c.deps, {
    tenantId,
    step: 'copilot_paired',
    status: 'ok',
    details: { via: c.chat.group ? 'grupo' : 'chat directo', ...c.monitor },
  })
  // En chat directo, desde ya es SU chat con el copiloto (sin destino en Avisos al equipo).
  if (!c.chat.group) c.chat = { chat: directChatKey(paired.id), group: false }
  await say(c, await welcome(c, paired))
}

/** ¿El LID (o el celular, si la persona no tiene) que llegó ya es de OTRA persona de la lista? */
async function takenByOther(c: RedeemCtx, m: MemberRow) {
  const conds = [
    ...(c.id.lid ? [eq(copilotMembers.lid, c.id.lid)] : []),
    ...(c.id.phone && !m.phone ? [eq(copilotMembers.phone, c.id.phone)] : []),
  ]
  if (!conds.length) return false
  const [other] = await c.deps.data.withSystem(
    (tx) =>
      tx
        .select({ id: copilotMembers.id })
        .from(copilotMembers)
        .where(
          and(eq(copilotMembers.tenantId, m.tenantId), ne(copilotMembers.id, m.id), or(...conds)),
        )
        .limit(1),
    { readOnly: true },
  )
  return Boolean(other)
}

/** Marca el código usado y anota la identidad en la persona (todo o nada). */
async function link(c: RedeemCtx, codeId: string, m: MemberRow): Promise<MemberRow | null> {
  return c.deps.data.withSystem(async (tx) => {
    const used = await tx
      .update(copilotPairingCodes)
      .set({ status: 'used', usedAt: c.now })
      .where(and(eq(copilotPairingCodes.id, codeId), eq(copilotPairingCodes.status, 'pending')))
      .returning({ id: copilotPairingCodes.id })
    if (!used.length) return null // Otro mensaje lo canjeó en el mismo instante.
    const [row] = await tx
      .update(copilotMembers)
      .set({
        ...(c.id.lid ? { lid: c.id.lid } : {}),
        ...(c.id.phone && !m.phone ? { phone: c.id.phone, phoneLearned: true } : {}),
        lastSeenAt: c.now,
      })
      .where(eq(copilotMembers.id, m.id))
      .returning()
    await auditSystem(tx, {
      tenantId: m.tenantId,
      action: 'copilot_member.paired',
      entity: 'copilot_member',
      entityId: m.id,
      // Sin el código ni el LID: solo qué se aprendió.
      diff: {
        name: m.name,
        via: c.chat.group ? 'grupo' : 'chat directo',
        lid: c.id.lid ? (m.lid && m.lid !== c.id.lid ? 'reemplazado' : 'anotado') : null,
        phone: c.id.phone && !m.phone ? 'anotado' : null,
      },
    })
    return row ?? null
  })
}

/** «Listo, <nombre>: ya te reconozco.» + la ayuda de su nivel. */
async function welcome(c: RedeemCtx, m: MemberRow): Promise<string> {
  return `Listo, ${m.name}: ya te reconozco.

${await helpFor(c.deps, m, c.chat.group)}`
}
