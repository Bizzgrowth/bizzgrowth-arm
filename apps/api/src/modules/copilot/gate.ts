import { maskPhone } from '@inmobiliaria/contracts'
import { and, arrayContains, count, eq, gte, or } from 'drizzle-orm'
import {
  aiAlertTargets,
  copilotMembers,
  copilotMessages,
  tenants,
  users,
  whatsappChannels,
} from '../../db/schema'
import { lidFromJid, phoneFromPnJid } from '../../integrations/whatsapp/identity'
import { digits } from '../../integrations/whatsapp/phone'
import { auditSystem } from '../../lib/audit'
import type { InboundJob, PipelineDeps } from '../messaging/pipeline/shared'
import { jobIdentity } from '../messaging/pipeline/shared'
import { logStep } from '../messaging/store'
import { saveSelfLid } from './self-lid'

/*
 * FILTROS DEL COPILOTO, del más barato al más caro y SIEMPRE antes de la IA:
 *   1. ¿el chat es del copiloto de ESTA inmobiliaria? Grupo: un destino con el tema `copilot`.
 *      Chat directo: quien escribe es una persona ACTIVA de la lista (celular o LID), sin
 *      destino. desactivada, excluida o quitada = es un cliente más (sigue el camino normal).
 *   1b. ¿el copiloto de la inmobiliaria está ENCENDIDO? (interruptor general)
 *   2. en grupo: ¿mencionaron a la línea o respondieron a un mensaje suyo?
 *   3. ¿quien escribe es una persona AUTORIZADA y encendida? (celular o LID; LID desconocido = no)
 *   4. límite de mensajes por grupo y por persona.
 * Lo que no pasa se descarta para el copiloto sin guardar su texto (en `copilot_messages`), sin
 * lead ni chat de cliente y sin IA; el monitor solo registra metadatos (`copilot_ignored`: motivo,
 * grupo y remitente enmascarado). (X5): el mensaje del GRUPO igual queda visible en la Bandeja
 * (`inbox-groups/store.ts`, antes de este filtro, sin IA) si la inmobiliaria muestra los grupos;
 * este filtro no cambia. Todo se lee de la base en CADA mensaje (sin caché): apagar a alguien rige
 * desde el mensaje siguiente.
 */

export const COPILOT_RATE = { perChatPerMinute: 12, perMemberPerMinute: 6 } as const

export type TargetRow = typeof aiAlertTargets.$inferSelect
export type MemberRow = typeof copilotMembers.$inferSelect

export interface CopilotChat {
  /** Destino del grupo (null en un chat directo: se reconoce por la persona). */
  target: TargetRow | null
  /** Clave del chat: el id del grupo o `directo:<persona>`. */
  chat: string
  group: boolean
}

/** Clave estable del chat directo de una persona (no cambia si aprende su celular o su LID). */
export const directChatKey = (memberId: string) => `directo:${memberId}`

/** 1. Chat del copiloto de ESTA inmobiliaria para el mensaje (o null: no es del copiloto). */
export async function copilotChatOf(
  deps: Pick<PipelineDeps, 'data'>,
  job: InboundJob,
): Promise<CopilotChat | null> {
  if (job.isGroup) {
    const [target] = await deps.data.withSystem(
      (tx) =>
        tx
          .select()
          .from(aiAlertTargets)
          .where(
            and(
              eq(aiAlertTargets.tenantId, job.tenantId),
              eq(aiAlertTargets.enabled, true),
              eq(aiAlertTargets.kind, 'group'),
              eq(aiAlertTargets.value, job.replyTo),
              arrayContains(aiAlertTargets.topics, ['copilot']),
            ),
          )
          .limit(1),
      { readOnly: true },
    )
    return target ? { target, chat: target.value, group: true } : null
  }
  // Chat directo: solo es del copiloto una persona ACTIVA de la lista (autorizada y, si está
  // vinculada a un usuario, con ese usuario activo). Desactivada, excluida o quitada = deja de ser
  // equipo: el mensaje sigue el camino de clientes (Empleado IA, lead y cifras).
  const id = jobIdentity(job)
  const conds = [
    ...(id.phone ? [eq(copilotMembers.phone, id.phone)] : []),
    ...(id.lid ? [eq(copilotMembers.lid, id.lid)] : []),
  ]
  if (!conds.length) return null
  const rows = await deps.data.withSystem(
    (tx) =>
      tx
        .select({
          id: copilotMembers.id,
          status: copilotMembers.status,
          userId: copilotMembers.userId,
        })
        .from(copilotMembers)
        .where(and(eq(copilotMembers.tenantId, job.tenantId), or(...conds)))
        .orderBy(copilotMembers.createdAt),
    { readOnly: true },
  )
  for (const r of rows) {
    if (r.status !== 'authorized') continue
    if (r.userId && !(await activeUser(deps, job.tenantId, r.userId))) continue
    return { target: null, chat: directChatKey(r.id), group: false }
  }
  return null
}

/** 1b. ¿El copiloto de la inmobiliaria está encendido? (se lee en cada mensaje, sin caché) */
export async function copilotEnabled(deps: Pick<PipelineDeps, 'data'>, tenantId: string) {
  const [row] = await deps.data.withSystem(
    (tx) => tx.select({ on: tenants.copilotEnabled }).from(tenants).where(eq(tenants.id, tenantId)),
    { readOnly: true },
  )
  return row?.on === true
}

/** La línea propia: su celular y su LID (aprendido). */
export async function selfOf(deps: Pick<PipelineDeps, 'data'>, channelId: string) {
  const [row] = await deps.data.withSystem(
    (tx) =>
      tx
        .select({ phone: whatsappChannels.phoneNumber, lid: whatsappChannels.selfLid })
        .from(whatsappChannels)
        .where(eq(whatsappChannels.id, channelId)),
    { readOnly: true },
  )
  return { phone: row?.phone ?? null, lid: row?.lid ?? null }
}

/**
 * Anota el LID propio de la línea: solo si está vacío, auditado, y nunca pisa uno distinto (queda
 * `self_lid_conflict` en el monitor). misma función que la resolución activa (self-lid.ts).
 */
const learnSelfLid = (
  deps: Pick<PipelineDeps, 'data' | 'logger'>,
  job: Pick<InboundJob, 'tenantId' | 'channelId'>,
  lid: string,
  source: string,
) => saveSelfLid(deps, { tenantId: job.tenantId, channelId: job.channelId, lid, source })

/** Mensaje propio en un grupo (`fromMe`): el autor es la línea → su LID. */
export async function learnFromOwnGroupMessage(
  deps: Pick<PipelineDeps, 'data' | 'logger'>,
  job: InboundJob,
) {
  const lid = jobIdentity(job).lid
  if (lid) await learnSelfLid(deps, job, lid, 'from_me')
}

const isSelf = (jid: string, self: { phone: string | null; lid: string | null }) => {
  const lid = lidFromJid(jid)
  if (lid) return lid === self.lid
  const phone = phoneFromPnJid(jid)
  return Boolean(phone && self.phone && digits(phone) === digits(self.phone))
}

/**
 * ¿El id citado es un mensaje que envió el copiloto en ESE chat y por ESTA línea? (auditoría
 * M4: con dos líneas por QR en el mismo grupo, cada una solo reconoce lo que envió ella).
 */
async function ownMessage(
  deps: Pick<PipelineDeps, 'data'>,
  job: Pick<InboundJob, 'tenantId' | 'channelId'>,
  chat: string,
  id: string,
) {
  const [row] = await deps.data.withSystem(
    (tx) =>
      tx
        .select({ id: copilotMessages.id })
        .from(copilotMessages)
        .where(
          and(
            eq(copilotMessages.tenantId, job.tenantId),
            eq(copilotMessages.chat, chat),
            eq(copilotMessages.channelId, job.channelId),
            eq(copilotMessages.providerMessageId, id),
            eq(copilotMessages.direction, 'out'),
          ),
        )
        .limit(1),
    { readOnly: true },
  )
  return Boolean(row)
}

const WRITTEN_MENTION = /@(\d{5,25})\b/g
/** Dígitos de las menciones escritas en el texto («@573001234567»). */
export const writtenMentions = (text: string | null | undefined) =>
  [...(text ?? '').matchAll(WRITTEN_MENTION)].map((m) => m[1] ?? '').filter(Boolean)

/**
 * 2. En grupo: ¿le hablan a la línea? Mención (`mentionedJid`) o respuesta a un mensaje suyo
 * (autor citado = la línea, o el id citado es uno que envió el copiloto: así se aprende el LID).
 * En un celular registrado (chat directo) todo mensaje es para el copiloto.
 */
export async function addressedToLine(
  deps: Pick<PipelineDeps, 'data' | 'logger'>,
  chat: CopilotChat,
  job: InboundJob,
): Promise<boolean> {
  if (!chat.group) return true
  const written = writtenMentions(job.text)
  if (!job.mentions?.length && !job.quotedId && !written.length) return false
  const self = await selfOf(deps, job.channelId)
  if (job.mentions?.some((m) => isSelf(m, self))) return true
  // respaldo cuando WhatsApp manda la mención solo como texto («@573001234567» o
  // «@<LID>») sin `mentionedJid`: vale si esos dígitos son el celular o el LID de la línea.
  const own = self.phone ? digits(self.phone) : ''
  if (
    written.some(
      (d) => d === self.lid || (own && (d === own || (d.length >= 10 && own.endsWith(d)))),
    )
  )
    return true
  if (!job.quotedId) return false
  if (job.quotedParticipant && isSelf(job.quotedParticipant, self)) return true
  // El LID de la línea NO se aprende aquí (aún no se sabe si quien cita está autorizado).
  return ownMessage(deps, job, chat.chat, job.quotedId)
}

/**
 * Respuesta (cita) a un mensaje que envió el copiloto → el autor citado es la línea: se aprende su
 * LID. (auditoría M4): SOLO después de que el remitente pasó la autorización; antes, un
 * participante cualquiera podía fijarlo con una cita fabricada.
 */
export async function learnSelfLidFromQuote(
  deps: Pick<PipelineDeps, 'data' | 'logger'>,
  chat: CopilotChat,
  job: InboundJob,
) {
  const lid = lidFromJid(job.quotedParticipant ?? '')
  if (!chat.group || !job.quotedId || !lid) return
  const self = await selfOf(deps, job.channelId)
  if (self.lid) return
  if (await ownMessage(deps, job, chat.chat, job.quotedId)) {
    await learnSelfLid(deps, job, lid, 'quote')
  }
}

/**
 * Auditoría 2 (H-CITA): ¿el mensaje CITADO es de alguien autorizado (la línea, un mensaje del
 * copiloto o una persona autorizada de esta inmobiliaria)? En un grupo, el texto de un participante
 * NO autorizado nunca llega a la IA (ni como contexto citado). En un chat directo solo están la
 * persona y la línea.
 */
export async function quotedFromAuthorized(
  deps: Pick<PipelineDeps, 'data'>,
  chat: CopilotChat,
  job: InboundJob,
): Promise<boolean> {
  if (!job.quotedId) return false
  if (!chat.group) return true
  const self = await selfOf(deps, job.channelId)
  if (job.quotedParticipant && isSelf(job.quotedParticipant, self)) return true
  if (await ownMessage(deps, job, chat.chat, job.quotedId)) return true
  const phone = phoneFromPnJid(job.quotedParticipant ?? '')
  const lid = lidFromJid(job.quotedParticipant ?? '')
  const conds = [
    ...(phone ? [eq(copilotMembers.phone, phone)] : []),
    ...(lid ? [eq(copilotMembers.lid, lid)] : []),
  ]
  if (!conds.length) return false
  const [m] = await deps.data.withSystem(
    (tx) =>
      tx
        .select({ id: copilotMembers.id })
        .from(copilotMembers)
        .where(
          and(
            eq(copilotMembers.tenantId, job.tenantId),
            eq(copilotMembers.status, 'authorized'),
            or(...conds),
          ),
        )
        .limit(1),
    { readOnly: true },
  )
  return Boolean(m)
}

/**
 * 3. Persona autorizada por celular o LID (de ESTA inmobiliaria). Se traen TODAS las filas que
 * coinciden (por celular y por LID): si cualquiera está excluida, queda excluida; si apuntan a dos
 * personas autorizadas distintas, se descarta (`ambiguous_member`, el admin lo arregla en el panel).
 * Solo con UNA fila autorizada se atiende, y se aprende el dato que le falte (LID o celular) sin
 * pisar uno que ya tenga otra fila (los índices únicos por inmobiliaria lo garantizan).
 */
export async function authorizedMember(
  deps: Pick<PipelineDeps, 'data' | 'logger'>,
  job: InboundJob,
): Promise<{
  member: MemberRow | null
  reason: 'unknown_sender' | 'excluded' | 'ambiguous_member' | 'user_inactive' | null
}> {
  const id = jobIdentity(job)
  if (!id.phone && !id.lid) return { member: null, reason: 'unknown_sender' }
  const conds = [
    ...(id.phone ? [eq(copilotMembers.phone, id.phone)] : []),
    ...(id.lid ? [eq(copilotMembers.lid, id.lid)] : []),
  ]
  const rows = await deps.data.withSystem(
    (tx) =>
      tx
        .select()
        .from(copilotMembers)
        .where(and(eq(copilotMembers.tenantId, job.tenantId), or(...conds))),
    { readOnly: true },
  )
  if (!rows.length) return { member: null, reason: 'unknown_sender' }
  if (rows.some((r) => r.status !== 'authorized')) return { member: null, reason: 'excluded' }
  if (rows.length > 1) return { member: null, reason: 'ambiguous_member' }
  const row = rows[0] as MemberRow
  // (auditoría M1): vinculada a un usuario del equipo que ya no está activo = excluida.
  if (row.userId && !(await activeUser(deps, row.tenantId, row.userId))) {
    return { member: null, reason: 'user_inactive' }
  }
  // Una sola fila coincide: nadie más en la inmobiliaria tiene ese celular ni ese LID.
  const learn = {
    ...(id.lid && !row.lid ? { lid: id.lid } : {}),
    ...(id.phone && !row.phone ? { phone: id.phone, phoneLearned: true } : {}),
  }
  try {
    const [updated] = await deps.data.withSystem(async (tx) => {
      const out = await tx
        .update(copilotMembers)
        .set({ ...learn, lastSeenAt: new Date() })
        .where(eq(copilotMembers.id, row.id))
        .returning()
      // (auditoría B2): lo que el copiloto aprende solo queda auditado (enmascarado).
      if (learn.lid || learn.phone) {
        await auditSystem(tx, {
          tenantId: row.tenantId,
          action: 'copilot_member.learned',
          entity: 'copilot_member',
          entityId: row.id,
          diff: {
            name: row.name,
            ...(learn.lid ? { lid: maskId(learn.lid) } : {}),
            ...(learn.phone ? { phone: maskPhone(learn.phone) } : {}),
          },
        })
      }
      return out
    })
    return { member: updated ?? row, reason: null }
  } catch (err) {
    // Carrera con otra fila que tomó ese dato en el mismo instante: no se aprende nada.
    deps.logger.warn(
      { err: err instanceof Error ? err.message : String(err), memberId: row.id },
      'copiloto: no se pudo anotar el LID o el celular aprendido',
    )
    return { member: row, reason: null }
  }
}

/** LID o celular enmascarado para la auditoría (nunca entero). */
export const maskId = (v: string) => `${v.slice(0, 3)}•••${v.slice(-3)}`

async function activeUser(deps: Pick<PipelineDeps, 'data'>, tenantId: string, userId: string) {
  const [u] = await deps.data.withSystem(
    (tx) =>
      tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.id, userId), eq(users.tenantId, tenantId), eq(users.isActive, true))),
    { readOnly: true },
  )
  return Boolean(u)
}

/** 4. ¿Pasó el límite de mensajes por minuto del grupo o de la persona? */
export async function rateLimited(
  deps: Pick<PipelineDeps, 'data'>,
  tenantId: string,
  chat: string,
  memberId: string,
  now: Date,
): Promise<boolean> {
  const since = new Date(now.getTime() - 60_000)
  const [byChat, byMember] = await deps.data.withSystem(
    (tx) =>
      Promise.all([
        tx
          .select({ n: count() })
          .from(copilotMessages)
          .where(
            and(
              eq(copilotMessages.tenantId, tenantId),
              eq(copilotMessages.chat, chat),
              eq(copilotMessages.direction, 'in'),
              eq(copilotMessages.status, 'handled'),
              gte(copilotMessages.createdAt, since),
            ),
          ),
        tx
          .select({ n: count() })
          .from(copilotMessages)
          .where(
            and(
              eq(copilotMessages.tenantId, tenantId),
              eq(copilotMessages.memberId, memberId),
              eq(copilotMessages.direction, 'in'),
              eq(copilotMessages.status, 'handled'),
              gte(copilotMessages.createdAt, since),
            ),
          ),
      ]),
    { readOnly: true },
  )
  return (
    (byChat[0]?.n ?? 0) >= COPILOT_RATE.perChatPerMinute ||
    (byMember[0]?.n ?? 0) >= COPILOT_RATE.perMemberPerMinute
  )
}

export const maskChat = (chat: string) =>
  chat.endsWith('@g.us')
    ? `${chat.slice(0, 6)}…@g.us`
    : chat.startsWith('directo:')
      ? 'chat directo'
      : maskPhone(chat)

/**
 * Descarta el mensaje: solo metadatos en el monitor (motivo, chat y remitente enmascarados). De
 * quien no está autorizado se guarda quién fue (sin texto) para que el admin lo pueda autorizar.
 */
export async function ignore(
  deps: Pick<PipelineDeps, 'data' | 'logger'>,
  job: InboundJob,
  chat: CopilotChat,
  reason: string,
) {
  const id = jobIdentity(job)
  await logStep(deps, {
    tenantId: job.tenantId,
    step: 'copilot_ignored',
    status: 'skipped',
    details: {
      reason,
      chat: maskChat(chat.chat),
      sender: id.phone ? maskPhone(id.phone) : id.lid ? 'LID' : null,
    },
  })
  if (reason !== 'unknown_sender') return
  await deps.data.withSystem((tx) =>
    tx.insert(copilotMessages).values({
      tenantId: job.tenantId,
      chat: chat.chat,
      direction: 'in',
      senderPhone: id.phone,
      senderLid: id.lid,
      senderName: job.senderName?.slice(0, 80) ?? null,
      status: 'ignored',
      reason,
    }),
  )
}
