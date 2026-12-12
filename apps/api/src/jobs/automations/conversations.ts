import { ASSISTANT_PAUSE_REASONS, STALE_CONVERSATION_HOURS } from '@inmobiliaria/contracts'
import { and, eq, inArray, lt, ne, sql } from 'drizzle-orm'
import { conversations, escalations } from '../../db/schema'
import { emitDomainEvent } from '../../lib/domain-events'
import { enabledTenants } from '../../modules/messaging/automations'
import { withLead } from '../../modules/messaging/conversation-kind'
import { createEscalationDedup } from '../../modules/messaging/escalations'
import { botCtx, setBotPaused } from '../../modules/messaging/store'
import { HOUR, type JobDeps, MIN } from './shared'

// ---------------------------------------------------------------------------
// Auto-despausa del bot (pausas automáticas; nunca la manual `#ia off`)
// ---------------------------------------------------------------------------

/**
 * las pausas del antiabuso NO se reanudan por tiempo aquí: tienen su propio enfriamiento
 * (`messaging/abuse`, al siguiente mensaje) o esperan a una persona (otro bot, segunda vez).
 */
const ABUSE_REASONS = `{${ASSISTANT_PAUSE_REASONS.join(',')}}`

export async function autoDespause(deps: JobDeps): Promise<number> {
  const now = deps.integrations.clock.now()
  const tenants = await deps.data.withSystem((tx) => enabledTenants(tx, 'auto_despause'))
  let count = 0
  for (const { tenantId, config } of tenants) {
    const cutoff = new Date(now.getTime() - config.hours * HOUR)
    count += await deps.data.withTenant(botCtx(tenantId), async (tx) => {
      // SQL explícito: subconsulta correlacionada (respuesta humana reciente) y fechas en texto.
      const ids = await tx.execute<{ id: string }>(sql`
        select c.id from public.conversations c
        where c.tenant_id = ${tenantId}::uuid and c.bot_paused
          -- el chat que abrió el equipo (chat nuevo o desde el celular) espera a una persona.
          and (c.bot_paused_reason is null or c.bot_paused_reason not in ('manual', 'taken', 'human_started'))
          and (c.bot_paused_reason is null or c.bot_paused_reason <> all(${ABUSE_REASONS}::text[]))
          and c.taken_by is null
          and c.bot_paused_at < ${cutoff.toISOString()}::timestamptz
          and not exists (
            select 1 from public.messages m
            where m.conversation_id = c.id and m.role = 'assistant' and m.sender_user_id is not null
              and m.created_at > ${cutoff.toISOString()}::timestamptz)
        limit 100`)
      const rows = ids.length
        ? await tx
            .select()
            .from(conversations)
            .where(
              inArray(
                conversations.id,
                [...ids].map((r) => r.id),
              ),
            )
        : []
      for (const row of rows) {
        // un chat de grupo nunca se pausa (no tiene Empleado IA ni lead).
        const conv = withLead(row)
        if (!conv) continue
        await setBotPaused(tx, conv, false, null)
        if (conv.status === 'escalated') {
          await tx
            .update(conversations)
            .set({ status: 'active' })
            .where(eq(conversations.id, conv.id))
        }
        // Escalaciones abiertas que nadie tomó → cerradas (comportamiento v1).
        await tx
          .update(escalations)
          .set({
            status: 'closed',
            closedAt: now,
            resolutionNotes: `Cerrada automáticamente: sin atención humana en ${config.hours} h; el Empleado IA se reactivó`,
          })
          .where(
            and(
              eq(escalations.tenantId, tenantId),
              eq(escalations.leadId, conv.leadId),
              eq(escalations.status, 'open'),
              lt(escalations.createdAt, cutoff),
              // una solicitud del titular (Ley 1581) la cierra una persona, nunca sola.
              ne(escalations.reason, 'data_rights'),
            ),
          )
        await emitDomainEvent(tx, tenantId, 'lead.bot_unpaused', {
          leadId: conv.leadId,
          conversationId: conv.id,
        })
      }
      return rows.length
    })
  }
  return count
}

// ---------------------------------------------------------------------------
// Conversaciones sin respuesta → escalación (dedup)
// ---------------------------------------------------------------------------

export async function escalateUnanswered(deps: JobDeps): Promise<number> {
  const now = deps.integrations.clock.now()
  const tenants = await deps.data.withSystem((tx) => enabledTenants(tx, 'unanswered_escalation'))
  let count = 0
  for (const { tenantId, config } of tenants) {
    const cutoff = new Date(now.getTime() - config.minutes * MIN)
    const floor = new Date(now.getTime() - 24 * HOUR)
    count += await deps.data.withTenant(botCtx(tenantId), async (tx) => {
      // Último mensaje de cada conversación activa no pausada: si es del cliente y es viejo.
      const rows = await tx.execute<{
        conversation_id: string
        lead_id: string
        lead_name: string | null
      }>(sql`
        select c.id as conversation_id, c.lead_id, l.name as lead_name
        from public.conversations c
        join public.leads l on l.id = c.lead_id
        join lateral (
          select m.role, m.created_at from public.messages m
          where m.conversation_id = c.id order by m.created_at desc limit 1
        ) last on true
        where c.tenant_id = ${tenantId}::uuid and c.status = 'active' and c.bot_paused = false
          and last.role = 'user' and last.created_at < ${cutoff.toISOString()}::timestamptz and last.created_at > ${floor.toISOString()}::timestamptz
        limit 50`)
      let n = 0
      for (const r of rows) {
        const res = await createEscalationDedup(
          tx,
          tenantId,
          {
            leadId: r.lead_id,
            conversationId: r.conversation_id,
            reason: 'unanswered',
            reasonDetail: `Conversación sin respuesta por más de ${config.minutes} minutos`,
            priority: 'high',
            origin: 'automatic',
            reporterName: r.lead_name,
          },
          now,
        )
        if (res.created) n++
      }
      return n
    })
  }
  return count
}

// ---------------------------------------------------------------------------
// Conversaciones abandonadas (sin actividad N h) → cerradas; lead caliente → escalación
// ---------------------------------------------------------------------------

export async function closeStaleConversations(
  deps: JobDeps,
  opts: { tenantId?: string } = {},
): Promise<{ conversations_closed: number; escalations_created: number }> {
  const now = deps.integrations.clock.now()
  // las horas son de CADA inmobiliaria (`settings.inbox.stale_conversation_hours`, 24 por
  // defecto, acotadas a 1–720). Cerrar solo es una marca: el chat sigue en la Bandeja.
  const nowIso = now.toISOString()
  const stale = await deps.data.withSystem((tx) =>
    tx.execute<{
      id: string
      tenant_id: string
      lead_id: string
      score: number
      hours: number
    }>(sql`
      with cfg as (
        select t.id as tenant_id,
          least(${STALE_CONVERSATION_HOURS.max}, greatest(${STALE_CONVERSATION_HOURS.min},
            coalesce(case when (t.settings->'inbox'->>'stale_conversation_hours') ~ '^[0-9]{1,6}$'
              then (t.settings->'inbox'->>'stale_conversation_hours')::int end,
              ${STALE_CONVERSATION_HOURS.default})))::int as hours
        from public.tenants t)
      select c.id, c.tenant_id, c.lead_id, l.score, cfg.hours
      from public.conversations c
      join public.leads l on l.id = c.lead_id
      join cfg on cfg.tenant_id = c.tenant_id
      where c.status = 'active'
        and c.started_at < ${nowIso}::timestamptz - make_interval(hours => cfg.hours)
        ${opts.tenantId ? sql`and c.tenant_id = ${opts.tenantId}::uuid` : sql``}
        and not exists (select 1 from public.messages m where m.conversation_id = c.id
          and m.created_at >= ${nowIso}::timestamptz - make_interval(hours => cfg.hours))
      limit 200`),
  )
  const out = { conversations_closed: 0, escalations_created: 0 }
  for (const c of stale) {
    await deps.data.withTenant(botCtx(c.tenant_id), async (tx) => {
      const [closed] = await tx
        .update(conversations)
        .set({ status: 'closed', endedAt: now })
        .where(and(eq(conversations.id, c.id), eq(conversations.status, 'active')))
        .returning({ id: conversations.id })
      if (!closed) return
      out.conversations_closed++
      if (c.score > 50) {
        const res = await createEscalationDedup(
          tx,
          c.tenant_id,
          {
            leadId: c.lead_id,
            reason: 'timeout',
            reasonDetail: `Conversación inactiva por ${c.hours} h con lead de alto puntaje`,
            priority: 'normal',
            origin: 'automatic',
          },
          now,
        )
        if (res.created) out.escalations_created++
      }
    })
  }
  return out
}
