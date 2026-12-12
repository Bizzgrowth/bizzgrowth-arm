import { eq, sql } from 'drizzle-orm'
import { conversationContext, conversations } from '../../db/schema'
import { reportAiFailure } from '../../modules/ai-alerts/incidents'
import { createEscalationDedup } from '../../modules/messaging/escalations'
import { tryKeyLocks } from '../../modules/messaging/locks'
import { processReply } from '../../modules/messaging/pipeline/reply'
import { planResumeTurn } from '../../modules/messaging/pipeline/resume-gates'
import { createdAtOf } from '../../modules/messaging/pipeline/shared'
import { replyWindow } from '../../modules/messaging/pipeline/wait'
import { botCtx, ensureContext, logStep } from '../../modules/messaging/store'
import { HOUR, type JobDeps } from './shared'

/*
 * GARANTÍA DE RESPUESTA (dueño: «que no se le olvide responder… buscamos un empleado IA,
 * no un bot»). Vigilante de cada minuto, ANTES de la escalación por «sin respuesta»
 * (`unanswered_escalation`): busca chats cuyo último mensaje es del cliente y NUNCA se procesó
 * (el turno se perdió: reinicio, trabajo caído, error interno) y:
 *  1. con el Empleado IA activo (sin pausa ni persona a cargo, chat abierto), sin turno en curso
 *     (candado por conversación libre) y pasado el tope de la ventana + 60 s → REINTENTA el turno
 *     UNA vez por el mismo camino del pipeline (`processReply`, con las compuertas de
 *     `planResumeTurn`, el candado y la ventana; traza «Reintento automático»);
 *  2. si en la pasada siguiente ese mismo mensaje sigue sin procesar → aviso al equipo por el tema
 *     «Fallas de la IA» y escalación (el chat queda escalado en la Bandeja con su botón
 *     «Responder con IA», como una falla de la IA).
 * Lo que la IA decidió no contestar (`sin_respuesta`), una falla de la IA ya avisada o un mensaje
 * con el chat en pausa quedan PROCESADOS: el vigilante no los toca. Nunca grupos (su
 * conversación tiene `group_id` y no lead; el Empleado IA no les responde) ni el copiloto. El
 * estado vive en `conversations.context` (`reply_watchdog`: mensaje y etapa) y se reclama de forma
 * atómica: nunca dos reintentos.
 */

/** Margen sobre el tope de la ventana antes de dar un turno por perdido. */
export const WATCHDOG_GRACE_SECONDS = 60
/** Mensajes más viejos no se reintentan (los cubren la Bandeja y `unanswered_escalation`). */
const WATCHDOG_MAX_AGE_HOURS = 6
const BATCH = 50

export const LOST_TURN_REASON =
  'El Empleado IA no respondió a un cliente ni tras reintentarlo automáticamente (el turno no terminó).'
const LOST_TURN_DETAIL =
  'El Empleado IA no respondió el último mensaje del cliente ni al reintentarlo: atiéndelo o usa «Responder con IA».'

type Stage = 'retried' | 'skipped' | 'alerted'

type Candidate = {
  conversation_id: string
  tenant_id: string
  lead_id: string
  lead_name: string | null
  message_id: string
  created_at: Date
  wd_message: string | null
  wd_stage: string | null
}

export interface WatchdogResult {
  retried: number
  alerted: number
}

/** Chats con el último mensaje del cliente sin procesar y más viejo que `olderThan`. */
function candidates(deps: JobDeps, olderThan: Date, floor: Date): Promise<Candidate[]> {
  return deps.data.withSystem(async (tx) => {
    const rows = await tx.execute<Candidate>(sql`
      select c.id as conversation_id, c.tenant_id, c.lead_id, l.name as lead_name,
             last.id as message_id, last.created_at,
             c.context->'reply_watchdog'->>'message_id' as wd_message,
             c.context->'reply_watchdog'->>'stage' as wd_stage
      from public.conversations c
      join public.leads l on l.id = c.lead_id
      left join public.conversation_context cc on cc.conversation_id = c.id
      join lateral (
        select m.id, m.role, m.created_at from public.messages m
        where m.conversation_id = c.id and m.role in ('user', 'assistant') and m.deleted_at is null
        order by m.created_at desc, m.id desc limit 1
      ) last on true
      where last.role = 'user'
        and c.group_id is null
        and c.status <> 'closed' and c.deleted_at is null
        and c.bot_paused = false and c.taken_by is null
        and last.created_at > coalesce(cc.last_processed_at, '-infinity'::timestamptz)
        and last.created_at < ${olderThan.toISOString()}::timestamptz
        and last.created_at > ${floor.toISOString()}::timestamptz
        and coalesce(l.phone, '') not like '%@g.us'
        and not exists (
          select 1 from public.copilot_members cm
          where cm.tenant_id = c.tenant_id
            and (cm.phone = l.phone or (cm.lid is not null and cm.lid = l.whatsapp_lid)))
        and (c.context->'reply_watchdog'->>'message_id' is distinct from last.id::text
             or c.context->'reply_watchdog'->>'stage' = 'retried')
      order by last.created_at
      limit ${BATCH}`)
    return [...rows]
  })
}

/**
 * Reclama la etapa del vigilante para ESE mensaje (atómico): `retried` solo si aún no se tocó;
 * `alerted`/`skipped` solo desde `retried` o sin tocar. false = otro ya lo hizo.
 */
async function claim(deps: JobDeps, c: Candidate, stage: Stage, from: 'new' | 'retried') {
  const mark = JSON.stringify({ message_id: c.message_id, stage })
  const rows = await deps.data.withTenant(botCtx(c.tenant_id), (tx) =>
    tx
      .update(conversations)
      .set({
        context: sql`coalesce(${conversations.context}, '{}'::jsonb) || jsonb_build_object('reply_watchdog', ${mark}::jsonb)`,
      })
      .where(
        sql`${conversations.id} = ${c.conversation_id}::uuid and ${
          from === 'new'
            ? sql`(${conversations.context}->'reply_watchdog'->>'message_id') is distinct from ${c.message_id}`
            : sql`${conversations.context}->'reply_watchdog'->>'message_id' = ${c.message_id}
                  and ${conversations.context}->'reply_watchdog'->>'stage' = 'retried'`
        }`,
      )
      .returning({ id: conversations.id }),
  )
  return rows.length > 0
}

/** Segunda falla: aviso «Fallas de la IA», escalación visible en la Bandeja y mensaje procesado. */
async function alertLostTurn(deps: JobDeps, c: Candidate, now: Date): Promise<boolean> {
  if (!(await claim(deps, c, 'alerted', 'retried'))) return false
  await deps.data.withTenant(botCtx(c.tenant_id), async (tx) => {
    await createEscalationDedup(
      tx,
      c.tenant_id,
      {
        leadId: c.lead_id,
        conversationId: c.conversation_id,
        reason: 'other',
        reasonDetail: LOST_TURN_DETAIL,
        priority: 'high',
        origin: 'automatic',
        reporterName: c.lead_name,
      },
      now,
    )
    // Como una falla de la IA: queda procesado y el botón «Responder con IA» lo retoma.
    // La fila puede no existir si el turno nunca arrancó.
    await ensureContext(tx, c.tenant_id, c.conversation_id)
    await tx
      .update(conversationContext)
      .set({ lastProcessedAt: createdAtOf(c.message_id), updatedAt: now })
      .where(eq(conversationContext.conversationId, c.conversation_id))
  })
  await reportAiFailure(deps, {
    tenantId: c.tenant_id,
    failure: { kind: 'unavailable', reason: LOST_TURN_REASON, summary: LOST_TURN_REASON },
    at: now,
  })
  return true
}

/** Primer intento: el mismo turno del pipeline, marcado como reintento. */
async function retryTurn(deps: JobDeps, c: Candidate): Promise<boolean> {
  const plan = await planResumeTurn(deps, c.tenant_id, c.conversation_id)
  const ready =
    plan?.resume.action === 'reply' && plan.job && plan.lastCustomer?.id === c.message_id
  if (!(await claim(deps, c, ready ? 'retried' : 'skipped', 'new'))) return false
  if (!ready || !plan?.job) return false
  await logStep(deps, {
    tenantId: c.tenant_id,
    phone: plan.job.phone,
    leadId: c.lead_id,
    step: 'reply_retry',
    status: 'ok',
    details: { conversationId: c.conversation_id, messageId: c.message_id },
  })
  try {
    await processReply(deps, { ...plan.job, origin: 'retry' })
  } catch (err) {
    // La pasada siguiente lo ve sin procesar y avisa (segunda falla).
    deps.logger.error(
      { err, tenantId: c.tenant_id, conversationId: c.conversation_id },
      'vigilante de respuestas: el reintento no terminó',
    )
  }
  return true
}

export async function watchUnansweredTurns(deps: JobDeps): Promise<WatchdogResult> {
  const now = deps.integrations.clock.now()
  // El tope más corto posible (5 s) + margen: cada inmobiliaria filtra luego con su ventana.
  const olderThan = new Date(now.getTime() - (5 + WATCHDOG_GRACE_SECONDS) * 1000)
  const floor = new Date(now.getTime() - WATCHDOG_MAX_AGE_HOURS * HOUR)
  const result: WatchdogResult = { retried: 0, alerted: 0 }
  for (const c of await candidates(deps, olderThan, floor)) {
    const { capSeconds } = await replyWindow(deps, c.tenant_id)
    const due = new Date(c.created_at).getTime() + (capSeconds + WATCHDOG_GRACE_SECONDS) * 1000
    if (due > now.getTime()) continue
    // Turno en curso (pensando o enviando): no es un turno perdido.
    const unlock = await tryKeyLocks(deps, [`wa-reply-conv:${c.conversation_id}`])
    if (!unlock) continue
    await unlock()
    const again = c.wd_message === c.message_id && c.wd_stage === 'retried'
    if (again) {
      if (await alertLostTurn(deps, c, now)) result.alerted++
    } else if (await retryTurn(deps, c)) {
      result.retried++
    }
  }
  return result
}
