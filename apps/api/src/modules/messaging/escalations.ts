import type { EscalationPriority } from '@inmobiliaria/contracts'
import { and, desc, eq, gte, inArray, isNotNull } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { pgErrorOf } from '../../db/ops/pg-error'
import { conversations, escalationAttachments, escalations, leads, messages } from '../../db/schema'
import { emitDomainEvent } from '../../lib/domain-events'
import { publishEvent } from '../../realtime/hub'
import { setBotPaused } from './store'

/*
 * Creación de escalaciones con deduplicación atómica (contrato B.7 del bot-gateway; también la
 * usan los jobs y las respuestas de propietarios). Una sola abierta por (tenant, lead, reason):
 *  - pre-check → si existe, se agrega una entrada a `history` y se sube la prioridad;
 *  - INSERT; si pierde la carrera (23505 en idx_escalations_unique_open) → misma fusión.
 * Al crear (traspaso): conversación `escalated` + bot en pausa (motivo `escalation`; las
 * informativas, `hold: false`, no) + evento de dominio
 * `escalation.created` (el outbox notifica al asesor) + tiempo real.
 * Fotos por WhatsApp (E-1): las imágenes que el cliente envió en esa conversación en las
 * últimas 24 h quedan como adjuntos de la escalación (al crearla y al fusionar un duplicado).
 */

/** Ventana y máximo de fotos de la conversación que se adjuntan a la escalación (E-1). */
export const WHATSAPP_IMAGE_WINDOW_MS = 24 * 60 * 60 * 1000
export const WHATSAPP_IMAGE_MAX = 10

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  heic: 'image/heic',
}

function imageMimeOf(url: string): string {
  const ext = url.split('?')[0]?.split('.').pop()?.toLowerCase() ?? ''
  return IMAGE_MIME_BY_EXT[ext] ?? 'image/jpeg'
}

/**
 * Adjunta a la escalación las fotos recientes que el cliente mandó por WhatsApp en la
 * conversación (mismo archivo privado `<tenant>/whatsapp/…`; no se duplica). Idempotente: no
 * repite las que ya están. Devuelve cuántas agregó.
 */
export async function attachConversationImages(
  tx: Tx,
  tenantId: string,
  escalationId: string,
  conversationId: string,
  now: Date,
): Promise<number> {
  const images = await tx
    .select({ url: messages.mediaUrl })
    .from(messages)
    .where(
      and(
        eq(messages.tenantId, tenantId),
        eq(messages.conversationId, conversationId),
        eq(messages.role, 'user'),
        eq(messages.mediaType, 'image'),
        isNotNull(messages.mediaUrl),
        gte(messages.createdAt, new Date(now.getTime() - WHATSAPP_IMAGE_WINDOW_MS)),
      ),
    )
    .orderBy(desc(messages.createdAt))
    .limit(WHATSAPP_IMAGE_MAX)
  if (images.length === 0) return 0
  const attached = await tx
    .select({ url: escalationAttachments.fileUrl })
    .from(escalationAttachments)
    .where(eq(escalationAttachments.escalationId, escalationId))
  const known = new Set(attached.map((a) => a.url))
  const fresh = [...new Set(images.map((i) => i.url).filter((u): u is string => Boolean(u)))]
    .filter((u) => !known.has(u))
    .reverse()
  if (fresh.length === 0) return 0
  await tx.insert(escalationAttachments).values(
    fresh.map((fileUrl) => ({
      tenantId,
      escalationId,
      fileUrl,
      mimeType: imageMimeOf(fileUrl),
      uploadedBy: null,
    })),
  )
  return fresh.length
}

export interface EscalationInput {
  leadId?: string | null
  conversationId?: string | null
  propertyId?: string | null
  reason: string
  reasonDetail?: string | null
  problemCategory?: string | null
  priority?: EscalationPriority
  origin?: 'manual' | 'automatic'
  reporterName?: string | null
  /**
   * `false` = escalación INFORMATIVA (dato faltante, pregunta para un asesor): avisa al
   * equipo y queda en Escalaciones, pero el chat no se marca «escalado» ni se pausa el Empleado IA.
   * Por defecto (traspaso) sí se marca y se pausa.
   */
  hold?: boolean
}

export type EscalationRow = typeof escalations.$inferSelect

export type EscalationOutcome =
  | {
      created: true
      escalation: EscalationRow
      lead: { id: string; name: string | null; phone: string | null } | null
      /** false = el Empleado IA sigue atendiendo (escalación informativa). */
      paused: boolean
    }
  | {
      created: false
      escalation: EscalationRow
      historyCount: number
      source: 'pre_check' | 'unique_constraint'
    }

const PRIORITY_ORDER: Record<string, number> = { normal: 0, high: 1, critical: 2 }

async function findOpen(tx: Tx, tenantId: string, leadId: string, reason: string) {
  const [row] = await tx
    .select()
    .from(escalations)
    .where(
      and(
        eq(escalations.tenantId, tenantId),
        eq(escalations.leadId, leadId),
        eq(escalations.reason, reason),
        inArray(escalations.status, ['open', 'in_progress']),
      ),
    )
    .for('update')
  return row ?? null
}

async function merge(
  tx: Tx,
  tenantId: string,
  existing: EscalationRow,
  input: EscalationInput,
  source: 'pre_check' | 'unique_constraint',
  now: Date,
): Promise<EscalationOutcome> {
  const history = Array.isArray(existing.history) ? [...(existing.history as unknown[])] : []
  const priority = input.priority ?? 'normal'
  history.push({
    at: now.toISOString(),
    origin: input.origin ?? 'automatic',
    priority,
    reason_detail: input.reasonDetail ?? null,
    reporter_name: input.reporterName ?? null,
  })
  const finalPriority =
    (PRIORITY_ORDER[priority] ?? 0) > (PRIORITY_ORDER[existing.priority] ?? 0)
      ? priority
      : existing.priority
  const [updated] = await tx
    .update(escalations)
    .set({ history, priority: finalPriority, updatedAt: now })
    .where(eq(escalations.id, existing.id))
    .returning()
  const conversationId = existing.conversationId ?? input.conversationId ?? null
  if (conversationId) {
    await attachConversationImages(tx, tenantId, existing.id, conversationId, now)
  }
  await emitDomainEvent(tx, tenantId, 'escalation.created', {
    escalationId: existing.id,
    deduplicated: true,
  })
  return { created: false, escalation: updated ?? existing, historyCount: history.length, source }
}

export async function createEscalationDedup(
  tx: Tx,
  tenantId: string,
  input: EscalationInput,
  now: Date,
): Promise<EscalationOutcome> {
  let lead: { id: string; name: string | null; phone: string | null } | null = null
  if (input.leadId) {
    const [l] = await tx
      .select({ id: leads.id, name: leads.name, phone: leads.phone })
      .from(leads)
      .where(and(eq(leads.id, input.leadId), eq(leads.tenantId, tenantId)))
    if (!l) throw Object.assign(new Error('Lead not found'), { code: 'LEAD_NOT_FOUND' })
    lead = l
    const existing = await findOpen(tx, tenantId, input.leadId, input.reason)
    if (existing) return merge(tx, tenantId, existing, input, 'pre_check', now)
  }

  let created: EscalationRow | undefined
  try {
    created = await tx.transaction(async (sp) => {
      const [row] = await sp
        .insert(escalations)
        .values({
          tenantId,
          leadId: input.leadId ?? null,
          conversationId: input.conversationId ?? null,
          propertyId: input.propertyId ?? null,
          reason: input.reason,
          reasonDetail: input.reasonDetail ?? null,
          problemCategory: input.problemCategory ?? null,
          priority: input.priority ?? 'normal',
          origin: input.origin ?? 'automatic',
          reporterName: input.reporterName ?? lead?.name ?? null,
          status: 'open',
        })
        .returning()
      return row
    })
  } catch (err) {
    const pg = pgErrorOf(err)
    if (pg?.code === '23505' && input.leadId) {
      const existing = await findOpen(tx, tenantId, input.leadId, input.reason)
      if (existing) return merge(tx, tenantId, existing, input, 'unique_constraint', now)
    }
    throw err
  }
  if (!created) throw new Error('No se pudo crear la escalación')

  // Conversación escalada + bot en pausa (lo reanuda la resolución o la auto-despausa).
  let conv = null
  if (input.conversationId) {
    ;[conv] = await tx
      .select()
      .from(conversations)
      .where(eq(conversations.id, input.conversationId))
  } else if (input.leadId) {
    ;[conv] = await tx
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.leadId, input.leadId),
          inArray(conversations.status, ['active', 'escalated']),
        ),
      )
      .orderBy(desc(conversations.createdAt))
      .limit(1)
  }
  const hold = input.hold !== false
  if (conv) {
    if (hold) {
      await tx
        .update(conversations)
        .set({ status: 'escalated' })
        .where(eq(conversations.id, conv.id))
      if (!conv.botPaused)
        await setBotPaused(tx, { ...conv, status: 'escalated' }, true, 'escalation')
    }
    if (!created.conversationId) {
      await tx
        .update(escalations)
        .set({ conversationId: conv.id })
        .where(eq(escalations.id, created.id))
    }
    await attachConversationImages(tx, tenantId, created.id, conv.id, now)
  }

  await emitDomainEvent(tx, tenantId, 'escalation.created', {
    escalationId: created.id,
    deduplicated: false,
  })
  await publishEvent(tx, tenantId, 'escalation.created', {
    id: created.id,
    ticketNumber: created.ticketNumber,
    priority: created.priority as EscalationPriority,
    reason: created.reason,
    leadId: created.leadId,
  })
  return { created: true, escalation: created, lead, paused: hold && Boolean(conv) }
}
