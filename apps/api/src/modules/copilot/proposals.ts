import { COPILOT_PROPOSAL_MINUTES } from '@inmobiliaria/contracts'
import { and, desc, eq, lte } from 'drizzle-orm'
import { copilotActions, copilotMembers, tenants } from '../../db/schema'
import type { PipelineDeps } from '../messaging/pipeline/shared'
import type { PreparedChoice, PreparedOp } from './actions/types'

/*
 * PROPUESTAS que esperan el SÍ (`copilot_actions`). Una pendiente por persona y chat:
 * corregirla ACTUALIZA la misma fila (nueva lista de operaciones, nuevo resumen y nuevo plazo).
 * Confirmar o cancelar «reclama» la fila con un UPDATE condicionado (`status = 'pending'`): dos SÍ
 * a la vez no la aplican dos veces.
 * la pendiente que reemplaza una corrección o una versión nueva queda `superseded`
 * («Reemplazada», antes `cancelled`); las vencidas las cierra el trabajo programado
 * (`expireDueProposals`) además de la verificación al confirmar.
 */

type Deps = Pick<PipelineDeps, 'data'>
export type ActionRow = typeof copilotActions.$inferSelect

export interface ProposalPayload {
  ops: PreparedOp[]
  /** Lo que la IA propuso (para que vea la propuesta al corregirla). */
  ai: { action: string; params: Record<string, unknown> }[]
  summary: string
  /** Pendiente de elegir una opción por número (aún no es una propuesta para el SÍ). */
  choice?: PreparedChoice
  /** Referencias del turno en que se pidió (para volver a preparar al elegir). */
  refs?: Record<string, [string, unknown][]>
  /** Auditoría 2 (H-CARRERA): mensaje que armó (o corrigió) la propuesta. */
  requestId?: string | null
}

export async function pendingOf(deps: Deps, tenantId: string, chat: string, memberId: string) {
  const [row] = await deps.data.withSystem(
    (tx) =>
      tx
        .select()
        .from(copilotActions)
        .where(
          and(
            eq(copilotActions.tenantId, tenantId),
            eq(copilotActions.chat, chat),
            eq(copilotActions.memberId, memberId),
            eq(copilotActions.status, 'pending'),
          ),
        )
        .limit(1),
    { readOnly: true },
  )
  return row ?? null
}

/** Propuesta cuyo resumen citaron (de cualquier persona: se valida quién confirma después). */
export async function proposalBySummary(deps: Deps, tenantId: string, messageId: string) {
  const [row] = await deps.data.withSystem(
    (tx) =>
      tx
        .select()
        .from(copilotActions)
        .where(
          and(
            eq(copilotActions.tenantId, tenantId),
            eq(copilotActions.summaryMessageId, messageId),
          ),
        )
        .orderBy(desc(copilotActions.createdAt))
        .limit(1),
    { readOnly: true },
  )
  return row ?? null
}

/** Crea la propuesta o reemplaza la pendiente de esa persona en ese chat. */
export async function saveProposal(
  deps: Deps,
  a: {
    tenantId: string
    chat: string
    /** Destino del grupo (null en un chat directo). */
    targetId: string | null
    memberId: string
    payload: ProposalPayload
    now: Date
  },
): Promise<ActionRow> {
  const expiresAt = new Date(a.now.getTime() + COPILOT_PROPOSAL_MINUTES * 60_000)
  const kind = a.payload.ops[0]?.kind ?? 'edit_property'
  return deps.data.withSystem(async (tx) => {
    const [current] = await tx
      .select({ id: copilotActions.id })
      .from(copilotActions)
      .where(
        and(
          eq(copilotActions.tenantId, a.tenantId),
          eq(copilotActions.chat, a.chat),
          eq(copilotActions.memberId, a.memberId),
          eq(copilotActions.status, 'pending'),
        ),
      )
      .for('update')
    // el historial es de solo agregar (0486): corregir NO reescribe la propuesta anterior;
    // la cierra (`superseded`, «reemplazada») y crea otra, en la misma transacción.
    if (current) await markReplaced(tx, current.id, a.now)
    const [row] = await tx
      .insert(copilotActions)
      .values({
        tenantId: a.tenantId,
        chat: a.chat,
        targetId: a.targetId,
        memberId: a.memberId,
        kind,
        payload: a.payload,
        expiresAt,
      })
      .returning()
    if (!row) throw new Error('copiloto: no se guardó la propuesta')
    return row
  })
}

type SystemTx = Parameters<Parameters<Deps['data']['withSystem']>[0]>[0]

export const REPLACED = 'reemplazada por una corrección'
export const EXPIRED = 'venció sin confirmar'

/** la anterior queda `superseded` (no `cancelled`: nadie la canceló, la reemplazó otra). */
const markReplaced = (tx: SystemTx, id: string, now: Date) =>
  tx
    .update(copilotActions)
    .set({ status: 'superseded', result: REPLACED, resolvedAt: now })
    .where(and(eq(copilotActions.id, id), eq(copilotActions.status, 'pending')))

/**
 * nueva versión de la propuesta pendiente (p. ej. el álbum sumó fotos) SIN reescribir la
 * anterior: la anterior queda «reemplazada» y la nueva conserva su plazo y su resumen en WhatsApp.
 * null = ya no estaba pendiente (la confirmaron o cancelaron en ese instante).
 */
export async function replaceProposal(
  deps: Deps,
  old: ActionRow,
  payload: ProposalPayload,
  now: Date,
): Promise<ActionRow | null> {
  return deps.data.withSystem(async (tx) => {
    const closed = await markReplaced(tx, old.id, now).returning({ id: copilotActions.id })
    if (!closed.length) return null
    const [row] = await tx
      .insert(copilotActions)
      .values({
        tenantId: old.tenantId,
        chat: old.chat,
        targetId: old.targetId,
        memberId: old.memberId,
        kind: payload.ops[0]?.kind ?? old.kind,
        payload,
        expiresAt: old.expiresAt,
        summaryMessageId: old.summaryMessageId,
      })
      .returning()
    return row ?? null
  })
}

export async function setSummaryMessage(deps: Deps, id: string, messageId: string | null) {
  if (!messageId) return
  await deps.data.withSystem((tx) =>
    // 0489: solo mientras está pendiente (resuelta, el resumen queda congelado).
    tx
      .update(copilotActions)
      .set({ summaryMessageId: messageId })
      .where(and(eq(copilotActions.id, id), eq(copilotActions.status, 'pending'))),
  )
}

/** Cierra la propuesta si seguía pendiente. false = otro la cerró antes. */
export async function closeProposal(
  deps: Deps,
  id: string,
  status: 'applied' | 'cancelled' | 'expired' | 'failed',
  result: string | null,
  now: Date,
): Promise<boolean> {
  const rows = await deps.data.withSystem((tx) =>
    tx
      .update(copilotActions)
      .set({ status, result: result?.slice(0, 2000) ?? null, resolvedAt: now })
      .where(and(eq(copilotActions.id, id), eq(copilotActions.status, 'pending')))
      .returning({ id: copilotActions.id }),
  )
  return rows.length > 0
}

/**
 * trabajo programado (cron de aprobaciones vencidas): las propuestas pendientes cuyo plazo
 * pasó quedan `expired` aunque nadie intente confirmarlas (el historial y la Bandeja muestran el
 * estado real y el SÍ tardío sigue respondiendo «ya venció»). Devuelve cuántas cerró.
 */
export async function expireDueProposals(deps: Deps, now: Date): Promise<number> {
  const rows = await deps.data.withSystem((tx) =>
    tx
      .update(copilotActions)
      .set({ status: 'expired', result: EXPIRED, resolvedAt: now })
      .where(and(eq(copilotActions.status, 'pending'), lte(copilotActions.expiresAt, now)))
      .returning({ id: copilotActions.id }),
  )
  return rows.length
}

/**
 * reclama la propuesta para EJECUTARLA solo si el copiloto de la inmobiliaria y la persona
 * siguen encendidos y con nivel de cambios, en la MISMA transacción y bloqueando sus filas
 * (`FOR SHARE`): si el admin apaga en ese instante, su UPDATE espera a este (y la propuesta ya
 * reclamada se ejecuta) o este espera al apagado y ve el estado nuevo (no ejecuta). Apagar cancela
 * las pendientes en su propia transacción (switch.ts), así que nunca quedan las dos cosas a medias.
 */
export async function claimProposal(
  deps: Deps,
  a: {
    id: string
    tenantId: string
    memberId: string
    now: Date
    /** false = la propuesta no cambia nada (enviar todas las fotos): basta estar encendida. */
    needsEdit?: boolean
  },
): Promise<'claimed' | 'off' | 'resolved'> {
  return deps.data.withSystem(async (tx) => {
    const [t] = await tx
      .select({ on: tenants.copilotEnabled })
      .from(tenants)
      .where(eq(tenants.id, a.tenantId))
      .for('share')
    const [m] = await tx
      .select({ status: copilotMembers.status, canEdit: copilotMembers.canEdit })
      .from(copilotMembers)
      .where(and(eq(copilotMembers.id, a.memberId), eq(copilotMembers.tenantId, a.tenantId)))
      .for('share')
    if (!t?.on || m?.status !== 'authorized' || (a.needsEdit !== false && !m.canEdit)) return 'off'
    const rows = await tx
      .update(copilotActions)
      .set({ status: 'applied', result: 'en curso', resolvedAt: a.now })
      .where(and(eq(copilotActions.id, a.id), eq(copilotActions.status, 'pending')))
      .returning({ id: copilotActions.id })
    return rows.length > 0 ? 'claimed' : 'resolved'
  })
}

/*
 * Auditoría A2: SOLO «sí» (con o sin tilde, repetido, con signos) o «confirmo» confirman. «ok»,
 * «listo», «claro», «va», «dale» o «correcto» NO: pueden ser un simple acuse de otra respuesta.
 */
const YES = /^[¡!]*(s[ií]+|confirmo)[\s.!¡👍]*$/iu
const NO = /^(no+|nop|cancela(r)?|cancelado|mejor no|olv[ií]dalo|d[eé]jalo así)[\s.!]*$/i

export const isYes = (text: string) => YES.test(text.trim())
export const isNo = (text: string) => NO.test(text.trim())
