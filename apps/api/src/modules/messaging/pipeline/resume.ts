import type { AssistantResume } from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import { JOB_NAMES } from '../../../integrations/runtime'
import { abuseGate } from '../abuse'
import { botCtx, ensureContext, logStep } from '../store'
import { lastAnswerAt, planResumeTurn } from './resume-gates'
import { type PipelineDeps, replyKey } from './shared'

/*
 * Turno al DEVOLVERLE EL CONTROL al Empleado IA. Lo dispara el outbox con
 * `lead.bot_unpaused` de una persona (`by: 'team'`: soltar o encender en la Bandeja, reanudar en
 * el lead, `#ia on`) y la escalación resuelta que reactiva al Empleado IA.
 *  - Lo que el equipo ya respondió queda atendido: el puntero `last_processed_at` avanza hasta su
 *    último mensaje (si no, el siguiente turno tomaría como pendientes mensajes ya contestados).
 *  - Si las compuertas lo permiten (`resume-gates.ts`) y el antiabuso no salta, se encola UN
 *    turno normal (`JOB_NAMES.reply`, misma `singletonKey` que el de un mensaje entrante, más el
 *    lock por conversación): si el cliente escribe justo ahora o se activa dos veces, corre uno.
 *    El turno junta TODOS los pendientes, muestra «escribiendo…»/«pensando…» y deja su traza con
 *    `trigger = 'resume'` («turno al devolver el control»).
 */

/** Solo evalúa (para avisar en el panel): qué hará el Empleado IA con lo pendiente. */
export async function previewResumeTurn(
  deps: PipelineDeps,
  tenantId: string,
  conversationId: string,
): Promise<AssistantResume> {
  const plan = await planResumeTurn(deps, tenantId, conversationId)
  return plan?.resume ?? { action: 'none', reason: 'closed', hours: null }
}

/** Evalúa y, si corresponde, encola el turno. Devuelve la decisión. */
export async function resumePendingTurn(
  deps: PipelineDeps,
  tenantId: string,
  conversationId: string,
): Promise<AssistantResume | null> {
  const plan = await planResumeTurn(deps, tenantId, conversationId)
  if (!plan) return null
  const { conv, lead, job, lastCustomer } = plan
  await deps.data.withTenant(botCtx(tenantId), async (tx) => {
    const answered = await lastAnswerAt(tx, conv.id)
    if (!answered) return
    await ensureContext(tx, tenantId, conv.id)
    // Monótono: nunca retrocede (un turno en curso pudo haberlo movido más adelante).
    await tx.execute(sql`update public.conversation_context
      set last_processed_at = greatest(coalesce(last_processed_at, '-infinity'::timestamptz),
        ${answered.toISOString()}::timestamptz), updated_at = now()
      where conversation_id = ${conv.id}::uuid`)
  })
  let resume = plan.resume
  if (job && lastCustomer) {
    const paused = await abuseGate(deps, {
      tenantId,
      conv,
      lead: { id: lead.id, name: lead.name },
      message: lastCustomer,
      phone: job.phone,
    })
    if (paused) resume = { action: 'none', reason: 'paused', hours: resume.hours }
    else {
      await deps.integrations.queue.send(
        JOB_NAMES.reply,
        { ...job },
        { singletonKey: replyKey(tenantId, job.phone, job.channelType) },
      )
    }
  }
  await logStep(deps, {
    tenantId,
    phone: job?.phone ?? lead.phone ?? null,
    leadId: lead.id,
    step: 'resume_turn',
    status: resume.action === 'reply' ? 'ok' : 'skipped',
    details: { action: resume.action, reason: resume.reason, hours: resume.hours },
  })
  return resume
}
