import {
  COPILOT_VOICE_PIN,
  type CopilotVoiceRejectReason,
  isCopilotMemberRecognized,
  maskPhone,
} from '@inmobiliaria/contracts'
import { and, eq, sql } from 'drizzle-orm'
import { copilotMembers, copilotVoiceCalls, copilotVoicePins } from '../../db/schema'
import { toE164 } from '../../integrations/whatsapp/phone'
import { auditSystem } from '../../lib/audit'
import { authorizedMember, copilotEnabled, type MemberRow } from '../copilot/gate'
import type { InboundJob, PipelineDeps } from '../messaging/pipeline/shared'
import { botCtx, tenantInfo } from '../messaging/store'
import { pinHash, pinMatches } from './secrets'
import {
  leftText,
  monthUsage,
  remainingSeconds,
  type VoiceCallRow,
  type VoiceSettingsRow,
} from './usage'

/*
 * SESIÓN DE UNA LLAMADA (= conversación de ElevenLabs). Reglas, todas en el servidor y
 * re-verificadas en CADA herramienta (sin caché, como el copiloto de texto):
 *   1. Quien llama es una persona del copiloto ENCENDIDA, con WhatsApp reconocido (conectada) y su
 *      celular = el número de WhatsApp de la llamada (Meta lo entrega verificado; no es un
 *      identificador de llamada falsificable como en la telefonía). Cualquier otra → frase fija y
 *      colgar; nunca un cliente.
 *   2. Interruptor general del copiloto y el de llamadas encendidos.
 *   3. PIN personal (4–6 dígitos): 3 fallos seguidos → bloqueado 15 min (auditado y avisado por
 *      WhatsApp a la persona); sin PIN verificado no hay consultas ni cambios.
 *   4. Tope de minutos del mes y tope por llamada: al llegar, se corta (las herramientas dejan de
 *      responder y le piden al agente colgar).
 */

export type VoiceDeps = PipelineDeps

export interface VoiceReply {
  respuesta: string
  /** El agente dice `respuesta` y cuelga (herramienta de sistema `end_call`). */
  colgar: boolean
}

export const TEAM_ONLY = 'Esta línea es solo para el equipo de la inmobiliaria. Hasta luego.'

const REASON_TEXT: Record<CopilotVoiceRejectReason, string> = {
  unknown_caller: TEAM_ONLY,
  excluded: TEAM_ONLY,
  not_recognized:
    'Tu WhatsApp aún no está conectado al copiloto. Pídele al administrador el código de conexión. Hasta luego.',
  calls_off: 'Las llamadas al copiloto están apagadas. Escríbeme por WhatsApp. Hasta luego.',
  copilot_off: 'El copiloto está apagado en este momento. Hasta luego.',
  no_pin:
    'No tienes PIN de llamadas. Pídeselo al administrador en la plataforma. Mientras tanto escríbeme por WhatsApp. Hasta luego.',
  pin_failed:
    'El PIN no es correcto y se acabaron los intentos. Por seguridad bloqueé las llamadas con tu número por 15 minutos. Hasta luego.',
  pin_locked:
    'Las llamadas con tu número están bloqueadas unos minutos por intentos fallidos de PIN. Escríbeme por WhatsApp. Hasta luego.',
  minutes_cap:
    'Se acabaron los minutos de llamadas de este mes. Sigue escribiéndome por WhatsApp. Hasta luego.',
  call_too_long:
    'Llegamos al tiempo máximo de la llamada. Si necesitas algo más, vuelve a llamar o escríbeme. Hasta luego.',
}

export const hangUp = (reason: CopilotVoiceRejectReason): VoiceReply => ({
  respuesta: REASON_TEXT[reason],
  colgar: true,
})

/** Persona que llama, con las mismas reglas del copiloto de texto (gate.ts `authorizedMember`). */
export async function callerMember(
  deps: VoiceDeps,
  tenantId: string,
  callerId: string | null,
): Promise<{
  member: MemberRow | null
  reason: CopilotVoiceRejectReason | null
  phone: string | null
}> {
  const phone = callerId ? toE164(callerId) : null
  if (!phone) return { member: null, reason: 'unknown_caller', phone: null }
  // Solo personas ya CONECTADAS (código de vinculación o reconocidas por el copiloto de texto):
  // se mira ANTES de `authorizedMember`, que anota el último uso (y la volvería «reconocida»).
  const rows = await deps.data.withSystem(
    (tx) =>
      tx
        .select({ lid: copilotMembers.lid, lastSeenAt: copilotMembers.lastSeenAt })
        .from(copilotMembers)
        .where(and(eq(copilotMembers.tenantId, tenantId), eq(copilotMembers.phone, phone))),
    { readOnly: true },
  )
  const seen = rows[0]?.lastSeenAt?.toISOString() ?? null
  if (
    rows.length === 1 &&
    !isCopilotMemberRecognized({ lid: rows[0]?.lid ?? null, lastSeenAt: seen })
  ) {
    return { member: null, reason: 'not_recognized', phone }
  }
  const job = { tenantId, from: phone, waIdentity: { phone, lid: null, bsuid: null } }
  const found = await authorizedMember(deps, job as InboundJob)
  const m = found.member
  if (!m) {
    const reason = found.reason === 'unknown_sender' ? 'unknown_caller' : 'excluded'
    return { member: null, reason, phone }
  }
  if (m.phone !== phone) return { member: null, reason: 'not_recognized', phone }
  if (!m.canQuery && !m.canEdit) return { member: null, reason: 'excluded', phone }
  return { member: m, reason: null, phone }
}

export async function timezoneOf(deps: VoiceDeps, tenantId: string) {
  const info = await deps.data.withTenant(botCtx(tenantId), (tx) => tenantInfo(tx, tenantId))
  return { timezone: info?.settings.timezone ?? 'America/Bogota', name: info?.name ?? '' }
}

/** La llamada de esa conversación (la crea con el primer contacto; idempotente). */
export async function openCall(
  deps: VoiceDeps,
  s: VoiceSettingsRow,
  a: { conversationId: string; callerId: string | null; now: Date },
): Promise<{ call: VoiceCallRow; member: MemberRow | null; created: boolean }> {
  const who = await callerMember(deps, s.tenantId, a.callerId)
  const [existing] = await deps.data.withSystem((tx) =>
    tx
      .select()
      .from(copilotVoiceCalls)
      .where(
        and(
          eq(copilotVoiceCalls.tenantId, s.tenantId),
          eq(copilotVoiceCalls.conversationId, a.conversationId),
        ),
      ),
  )
  if (existing) {
    // Otra persona en la misma conversación (no debería pasar): no se le atiende.
    const same = existing.memberId && who.member?.id === existing.memberId
    return { call: existing, member: same ? who.member : null, created: false }
  }
  const [row] = await deps.data.withSystem(async (tx) => {
    const out = await tx
      .insert(copilotVoiceCalls)
      .values({
        tenantId: s.tenantId,
        conversationId: a.conversationId,
        memberId: who.member?.id ?? null,
        caller: who.phone ? maskPhone(who.phone) : null,
        status: who.member ? 'pin_pending' : 'rejected',
        reason: who.reason,
        startedAt: a.now,
        // Rechazada desde el inicio: el agente cuelga enseguida (el post-llamada pone la duración).
        endedAt: who.member ? null : a.now,
      })
      .onConflictDoNothing()
      .returning()
    if (out[0]) {
      await auditSystem(tx, {
        tenantId: s.tenantId,
        action: who.member ? 'copilot_voice.call_started' : 'copilot_voice.call_rejected',
        entity: 'copilot_voice_call',
        entityId: out[0].id,
        diff: {
          caller: who.phone ? maskPhone(who.phone) : null,
          ...(who.member ? { member: who.member.name } : { reason: who.reason }),
        },
      })
    }
    return out
  })
  if (row) return { call: row, member: who.member, created: true }
  return openCall(deps, s, a)
}

export async function updateCall(
  deps: VoiceDeps,
  id: string,
  set: Partial<typeof copilotVoiceCalls.$inferInsert>,
) {
  await deps.data.withSystem((tx) =>
    tx.update(copilotVoiceCalls).set(set).where(eq(copilotVoiceCalls.id, id)),
  )
}

export const rejectCall = (
  deps: VoiceDeps,
  call: VoiceCallRow,
  reason: CopilotVoiceRejectReason,
) =>
  call.status === 'ended'
    ? Promise.resolve()
    : updateCall(deps, call.id, {
        status: 'rejected',
        reason,
        endedAt: call.endedAt ?? deps.integrations.clock.now(),
      })

/**
 * Lo que se vuelve a mirar en cada herramienta: interruptores, persona y minutos. Devuelve el
 * motivo para colgar o null (sigue), y el aviso de «quedan pocos minutos» una vez por llamada.
 */
export async function callGate(
  deps: VoiceDeps,
  s: VoiceSettingsRow,
  call: VoiceCallRow,
  member: MemberRow | null,
  now: Date,
): Promise<{ stop: CopilotVoiceRejectReason | null; warn: string | null }> {
  if (call.status === 'rejected' || call.status === 'ended')
    return {
      stop: (call.reason as CopilotVoiceRejectReason | null) ?? 'unknown_caller',
      warn: null,
    }
  if (!member) return { stop: 'unknown_caller', warn: null }
  if (!s.enabled) return { stop: 'calls_off', warn: null }
  if (!(await copilotEnabled(deps, s.tenantId))) return { stop: 'copilot_off', warn: null }
  if (now.getTime() - call.startedAt.getTime() > s.maxCallMinutes * 60_000)
    return { stop: 'call_too_long', warn: null }
  const { timezone } = await timezoneOf(deps, s.tenantId)
  const usage = await deps.data.withSystem(
    (tx) =>
      monthUsage(tx, { tenantId: s.tenantId, timezone, now, maxCallMinutes: s.maxCallMinutes }),
    { readOnly: true },
  )
  const left = remainingSeconds(s, usage)
  if (left <= 0) return { stop: 'minutes_cap', warn: null }
  const limit = s.monthlyMinutes * 60
  const near = limit > 0 && usage.usedSeconds >= (limit * s.warnPercent) / 100
  if (near && !call.warnedAt) {
    await updateCall(deps, call.id, { warnedAt: now })
    return { stop: null, warn: `Ojo: de las llamadas de este mes ${leftText(left)}.` }
  }
  return { stop: null, warn: null }
}

export type PinOutcome =
  | { ok: true }
  | { ok: false; reason: 'no_pin' | 'pin_locked' | 'pin_failed' }
  | { ok: false; reason: 'wrong'; left: number }

/**
 * Verifica el PIN de la persona (3 fallos seguidos → bloqueo de 15 min). El intento se cuenta en
 * una sola sentencia (dos llamadas a la vez no ganan intentos de más).
 */
export async function checkPin(
  deps: VoiceDeps,
  call: VoiceCallRow,
  member: MemberRow,
  pin: string,
  now: Date,
): Promise<PinOutcome> {
  const [row] = await deps.data.withSystem((tx) =>
    tx.select().from(copilotVoicePins).where(eq(copilotVoicePins.memberId, member.id)),
  )
  if (!row) return { ok: false, reason: 'no_pin' }
  if (row.lockedUntil && row.lockedUntil > now) return { ok: false, reason: 'pin_locked' }
  const good =
    /^\d{4,6}$/.test(pin) &&
    pinMatches(row.pinHash, pinHash(deps.env.BETTER_AUTH_SECRET, member.tenantId, member.id, pin))
  if (good) {
    await deps.data.withSystem(async (tx) => {
      await tx
        .update(copilotVoicePins)
        .set({ failedAttempts: 0, lockedUntil: null })
        .where(eq(copilotVoicePins.memberId, member.id))
      await tx
        .update(copilotVoiceCalls)
        .set({ status: 'active', pinVerifiedAt: now })
        .where(eq(copilotVoiceCalls.id, call.id))
    })
    return { ok: true }
  }
  const lockUntil = new Date(now.getTime() + COPILOT_VOICE_PIN.lockMinutes * 60_000)
  const [after] = await deps.data.withSystem(async (tx) => {
    await tx
      .update(copilotVoiceCalls)
      .set({ pinAttempts: sql`${copilotVoiceCalls.pinAttempts} + 1` })
      .where(eq(copilotVoiceCalls.id, call.id))
    return tx
      .update(copilotVoicePins)
      .set({
        failedAttempts: sql`case when ${copilotVoicePins.failedAttempts} + 1 >= ${COPILOT_VOICE_PIN.attempts} then 0 else ${copilotVoicePins.failedAttempts} + 1 end`,
        lockedUntil: sql`case when ${copilotVoicePins.failedAttempts} + 1 >= ${COPILOT_VOICE_PIN.attempts} then ${lockUntil.toISOString()}::timestamptz else ${copilotVoicePins.lockedUntil} end`,
      })
      .where(eq(copilotVoicePins.memberId, member.id))
      .returning({
        failed: copilotVoicePins.failedAttempts,
        lockedUntil: copilotVoicePins.lockedUntil,
      })
  })
  if (after?.lockedUntil && after.lockedUntil > now) {
    await deps.data.withSystem((tx) =>
      auditSystem(tx, {
        tenantId: member.tenantId,
        action: 'copilot_voice.pin_locked',
        entity: 'copilot_member',
        entityId: member.id,
        diff: { name: member.name, minutes: COPILOT_VOICE_PIN.lockMinutes },
      }),
    )
    return { ok: false, reason: 'pin_failed' }
  }
  return { ok: false, reason: 'wrong', left: COPILOT_VOICE_PIN.attempts - (after?.failed ?? 0) }
}
