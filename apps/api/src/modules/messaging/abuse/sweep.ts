import { ASSISTANT_PAUSE_REASONS } from '@inmobiliaria/contracts'
import { eq, sql } from 'drizzle-orm'
import { conversationContext } from '../../../db/schema'
import { resumePendingTurn } from '../pipeline/resume'
import { lastAnswerAt } from '../pipeline/resume-gates'
import type { PipelineDeps } from '../pipeline/shared'
import { botCtx, ensureContext } from '../store'
import { contactConversationOf, resumeIfCooldownOver } from './resume'

/*
 * Barrido de enfriamientos vencidos (cron de cada minuto, `JOB_NAMES.abuseCooldown`).
 * Antes una pausa del antiabuso solo se reanudaba si el cliente volvía a escribir: el que
 * esperaba respuesta («perfecto, quiero visitarlo») se quedaba en silencio. Ahora, al vencer el
 * enfriamiento, la conversación se reanuda (nota interna «Reanudé…») y el Empleado IA contesta lo
 * que quedó pendiente con el mismo turno de «devolver el control» (`pipeline/resume.ts`, con sus
 * compuertas y el antiabuso). Un bot de verdad vuelve a caer en los detectores y, por ser la
 * segunda pausa en 24 h, ya espera a una persona.
 */

const ABUSE_REASONS = `{${ASSISTANT_PAUSE_REASONS.join(',')}}`
const BATCH = 100

export async function resumeDueAbusePauses(deps: PipelineDeps): Promise<number> {
  const now = deps.integrations.clock.now()
  // Pocas filas: índice parcial de conversaciones en pausa (`bot_paused`).
  const due = await deps.data.withSystem((tx) =>
    tx.execute<{ id: string; tenant_id: string }>(sql`
      select c.id, c.tenant_id from public.conversations c
      where c.bot_paused and c.status <> 'closed' and c.taken_by is null
        and c.lead_id is not null
        and c.bot_paused_reason = any(${ABUSE_REASONS}::text[])
        and c.context -> 'abuse' ->> 'active' = 'true'
        and (c.context -> 'abuse' ->> 'resume_at') is not null
        and (c.context -> 'abuse' ->> 'resume_at')::timestamptz <= ${now.toISOString()}::timestamptz
      order by c.bot_paused_at
      limit ${BATCH}`),
  )
  let resumed = 0
  for (const row of due) {
    const conv = await contactConversationOf(deps, row.tenant_id, row.id)
    if (!conv) continue
    const last = await deps.data.withTenant(botCtx(row.tenant_id), (tx) =>
      tx.execute<{ created_at: Date | string; phone: string | null }>(sql`
        select m.created_at, (select l.phone from public.leads l where l.id = c.lead_id) as phone
        from public.conversations c
        left join lateral (select created_at from public.messages
          where conversation_id = c.id and role = 'user' order by created_at desc limit 1) m on true
        where c.id = ${conv.id}::uuid`),
    )
    // Los detectores vuelven a contar desde el último mensaje del cliente (como al escribir).
    const createdAt = last[0]?.created_at
    const ok = await resumeIfCooldownOver(deps, {
      tenantId: row.tenant_id,
      conv,
      leadId: conv.leadId,
      phone: last[0]?.phone ?? null,
      since: createdAt ? new Date(createdAt) : now,
      via: 'sweep',
    })
    if (!ok) continue
    resumed++
    // Durante la pausa, el turno que ya estaba en la cola marcó como atendidos los mensajes del
    // cliente sin contestarlos (`reply.ts`): lo que llegó después de nuestra última respuesta
    // vuelve a quedar pendiente (mismo criterio que «Responder con IA», `manual-turn.ts`).
    await deps.data.withTenant(botCtx(row.tenant_id), async (tx) => {
      const answered = await lastAnswerAt(tx, conv.id)
      await ensureContext(tx, row.tenant_id, conv.id)
      await tx
        .update(conversationContext)
        .set({ lastProcessedAt: answered, updatedAt: now })
        .where(eq(conversationContext.conversationId, conv.id))
    })
    // Contesta lo pendiente (si lo último es del cliente y las compuertas lo permiten).
    await resumePendingTurn(deps, row.tenant_id, conv.id)
  }
  return resumed
}
