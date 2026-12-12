import type { LeadClosingStatus, LeadDetail, LeadStatus } from '@inmobiliaria/contracts'
import { and, desc, eq, isNull } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { conversations, leadCloseSuggestions, leads, messages } from '../../db/schema'
import { audit } from '../../lib/audit'
import { emitDomainEvent } from '../../lib/domain-events'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import * as repo from './repo'
import { isClosingStatus, verifyPatch } from './review-sql'
import { loadDetail, NOT_FOUND, publishLead } from './service/helpers'

/*
 * lo que el asistente y el portal NO deciden solos.
 *
 * - Cierres (SEC-28): el asistente nunca pone `won`/`lost`; deja una sugerencia con evidencia
 *   (último mensaje real del cliente, lo guarda la API, no el modelo) que el equipo confirma o
 *   descarta. Confirmar aplica el estado como un cambio manual (evento, auditoría, SSE).
 * - Verificación (SEC-19): un "Me interesa" del portal nace sin verificar y no cuenta en las
 *   métricas. Señales: el cliente escribe por WhatsApp (`messaging/store`), una cita suya pasa a
 *   confirmada o realizada (trigger de la migración 0161) o un asesor lo valida aquí.
 */

// --- Sugerencias de cierre (asistente) ---------------------------------------------------

/** Último mensaje del cliente en cualquier conversación del lead (evidencia real). */
async function lastClientMessage(tx: Tx, leadId: string) {
  const [row] = await tx
    .select({
      id: messages.id,
      conversationId: messages.conversationId,
      content: messages.content,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .where(and(eq(conversations.leadId, leadId), eq(messages.role, 'user')))
    .orderBy(desc(messages.createdAt))
    .limit(1)
  return row ?? null
}

const EVIDENCE_CHARS = 1000

/**
 * Registra (o reemplaza) la sugerencia de cierre pendiente del lead. No cambia el estado. Si el
 * lead ya está cerrado por una persona, no hace nada (devuelve null).
 */
export async function suggestClose(
  tx: Tx,
  input: {
    tenantId: string
    lead: { id: string; status: string }
    suggestedStatus: LeadClosingStatus
    reason: string | null
  },
): Promise<{ id: string } | null> {
  if (isClosingStatus(input.lead.status)) return null
  const evidence = await lastClientMessage(tx, input.lead.id)
  const values = {
    suggestedStatus: input.suggestedStatus,
    reason: input.reason ? input.reason.slice(0, 500) : null,
    conversationId: evidence?.conversationId ?? null,
    evidenceMessageId: evidence?.id ?? null,
    evidenceText: evidence ? evidence.content.slice(0, EVIDENCE_CHARS) : null,
    evidenceAt: evidence?.createdAt ?? null,
  }
  const [pending] = await tx
    .select({ id: leadCloseSuggestions.id })
    .from(leadCloseSuggestions)
    .where(
      and(
        eq(leadCloseSuggestions.leadId, input.lead.id),
        eq(leadCloseSuggestions.status, 'pending'),
      ),
    )
    .for('update')
  if (pending) {
    await tx
      .update(leadCloseSuggestions)
      .set({ ...values, createdAt: new Date() })
      .where(eq(leadCloseSuggestions.id, pending.id))
    return pending
  }
  const [row] = await tx
    .insert(leadCloseSuggestions)
    .values({ tenantId: input.tenantId, leadId: input.lead.id, ...values })
    .returning({ id: leadCloseSuggestions.id })
  return row ?? null
}

// --- Acciones del panel --------------------------------------------------------------------

async function lockPending(tx: Tx, leadId: string, suggestionId: string) {
  const [s] = await tx
    .select()
    .from(leadCloseSuggestions)
    .where(and(eq(leadCloseSuggestions.leadId, leadId), eq(leadCloseSuggestions.status, 'pending')))
    .for('update')
  // Ya resuelta o reemplazada por otra del asistente: el usuario debe ver la vigente.
  if (!s || s.id !== suggestionId) {
    throw errors.conflict('La sugerencia ya no está vigente; recarga el lead', {
      current: s?.id ?? null,
    })
  }
  return s
}

/** Confirma la sugerencia: el lead pasa al estado sugerido (cambio manual del usuario). */
export async function confirmCloseSuggestion(
  scope: Scope,
  leadId: string,
  suggestionId: string,
): Promise<LeadDetail> {
  return scope.db.run(async (tx) => {
    const before = await repo.findById(tx, leadId, true)
    if (!before) throw errors.notFound(NOT_FOUND)
    const s = await lockPending(tx, leadId, suggestionId)
    const to = s.suggestedStatus as LeadStatus
    await tx
      .update(leadCloseSuggestions)
      .set({ status: 'confirmed', resolvedBy: scope.auth.userId, resolvedAt: new Date() })
      .where(eq(leadCloseSuggestions.id, s.id))
    if (before.status !== to) {
      await repo.update(tx, leadId, { status: to })
      await emitDomainEvent(tx, scope.auth.tenant.id, 'lead.status_changed', {
        leadId,
        from: before.status as LeadStatus,
        to,
      })
    }
    await audit(tx, scope, {
      action: 'lead.close_confirmed',
      entity: 'lead',
      entityId: leadId,
      diff: { status: { from: before.status, to }, suggestionId: s.id },
    })
    await publishLead(tx, scope, leadId, to)
    return loadDetail(tx, scope, leadId)
  })
}

/** Descarta la sugerencia: el lead sigue como estaba. */
export async function dismissCloseSuggestion(
  scope: Scope,
  leadId: string,
  suggestionId: string,
): Promise<LeadDetail> {
  return scope.db.run(async (tx) => {
    const lead = await repo.findById(tx, leadId)
    if (!lead) throw errors.notFound(NOT_FOUND)
    const s = await lockPending(tx, leadId, suggestionId)
    await tx
      .update(leadCloseSuggestions)
      .set({ status: 'dismissed', resolvedBy: scope.auth.userId, resolvedAt: new Date() })
      .where(eq(leadCloseSuggestions.id, s.id))
    await audit(tx, scope, {
      action: 'lead.close_dismissed',
      entity: 'lead',
      entityId: leadId,
      diff: { suggestedStatus: s.suggestedStatus, suggestionId: s.id },
    })
    await publishLead(tx, scope, leadId, lead.status)
    return loadDetail(tx, scope, leadId)
  })
}

/** Un asesor valida a mano a un cliente sin verificar (idempotente). */
export async function verifyLead(scope: Scope, leadId: string): Promise<LeadDetail> {
  return scope.db.run(async (tx) => {
    const lead = await repo.findById(tx, leadId, true)
    if (!lead) throw errors.notFound(NOT_FOUND)
    if (!lead.verifiedAt) {
      await tx
        .update(leads)
        .set(verifyPatch(lead, 'advisor', scope.auth.userId))
        .where(and(eq(leads.id, leadId), isNull(leads.verifiedAt)))
      await audit(tx, scope, {
        action: 'lead.verified',
        entity: 'lead',
        entityId: leadId,
        diff: { verifiedVia: 'advisor' },
      })
      await publishLead(tx, scope, leadId, lead.status)
    }
    return loadDetail(tx, scope, leadId)
  })
}
