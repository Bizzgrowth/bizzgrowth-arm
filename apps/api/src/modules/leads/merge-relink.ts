import type { EscalationHistoryEntry, EscalationStatus } from '@inmobiliaria/contracts'
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import {
  consentRecords,
  dataSubjectRequests,
  escalations,
  leadCloseSuggestions,
  leadNotes,
  type leads,
} from '../../db/schema'
import { publishEvent } from '../../realtime/hub'
import { leadConsentsWhere } from '../consents/subjects'
import type { MergeActor } from './merge-actor'
import { isClosingStatus } from './review-sql'

/*
 * lo que la fusión de leads (`merge.ts`) mueve además de conversaciones, citas y memoria,
 * para que NADA del lead fusionado se pierda al borrarlo (FK en cascada o `set null`). Todo corre
 * en la MISMA transacción de la fusión (RLS del tenant: los dos leads ya están bloqueados y son
 * del tenant del contexto; nada de otra inmobiliaria se toca ni se lee).
 *
 *  - Escalaciones: se mueven todas. Si los dos tienen una ABIERTA por el mismo motivo (índice
 *    único de abiertas por lead+motivo), la del fusionado se cierra como duplicada con una nota
 *    que remite a la del principal (queda en su historial: `deduplicated`).
 *  - Propiedades vistas: las que el principal no tenía se mueven; si ya la tenía, se conserva la
 *    suya y se le suman las notas del fusionado (lo demás de la fila es redundante).
 *  - Notas del equipo (`lead_notes`): pasan todas al principal, con su autor y fecha.
 *  - Sugerencias de cierre del asistente (`lead_close_suggestions`; una pendiente por lead). Las
 *    ya resueltas se mueven tal cual (historial). CRITERIO para la pendiente del fusionado:
 *      · si el principal ya está cerrado (ganado/perdido por una persona), se mueve DESCARTADA;
 *      · si el principal también tiene una pendiente (sea equivalente — mismo estado sugerido — o
 *        no), queda pendiente la de evidencia más reciente (`evidence_at`, si no `created_at`;
 *        empate → la del principal), como cuando el asistente reemplaza su sugerencia; la otra se
 *        mueve DESCARTADA (con quién unió y cuándo), así nunca hay dos pendientes ni se pierde la
 *        evidencia;
 *      · si no, se mueve pendiente.
 *  - Solicitudes de los titulares (`data_subject_requests`): `lead_id` pasa al principal (la
 *    leyenda "en trámite" y la exportación las ven); `subject_ref` NO cambia: sigue siendo el id
 *    con el que se relaciona con la evidencia de autorizaciones.
 *  - Autorizaciones (`consent_records`): son evidencia de SOLO INSERCIÓN (0191/0201): no se
 *    reescriben (ni versión, ni huella, ni fecha, ni el titular). El principal las ve por el alias
 *    de `lead_merges` (`consents/subjects.ts`); aquí solo se listan para la auditoría.
 *
 * Fuera a propósito (el rol de la app no las puede modificar y moverlas exigiría una migración
 * que no hace falta): `monitor_process_logs` (trazas operativas que se purgan por antigüedad; la
 * supresión las encuentra por las identidades unidas) y `availability_inquiries` (deduplicación
 * diaria del aviso al propietario por inmueble: la fila sigue, solo pierde el enlace al lead).
 */

type LeadRow = typeof leads.$inferSelect

export interface MergeRelinked {
  escalationsDeduplicated: string[]
  closeSuggestionsMoved: number
  closeSuggestionsDismissed: string[]
  dataRequests: string[]
  consents: string[]
}

const OPEN = ['open', 'in_progress']

async function moveEscalations(tx: Tx, actor: MergeActor, target: LeadRow, source: LeadRow) {
  const open = await tx
    .select({
      id: escalations.id,
      leadId: escalations.leadId,
      reason: escalations.reason,
      status: escalations.status,
      ticket: escalations.ticketNumber,
      notes: escalations.resolutionNotes,
      assignedTo: escalations.assignedTo,
    })
    .from(escalations)
    .where(
      and(inArray(escalations.leadId, [target.id, source.id]), inArray(escalations.status, OPEN)),
    )
    .for('update')
  const kept = new Map(open.filter((e) => e.leadId === target.id).map((e) => [e.reason, e]))
  const dups = open.filter((e) => e.leadId === source.id && kept.has(e.reason))
  const now = new Date()
  for (const d of dups) {
    const note = `Duplicada al unir clientes: el seguimiento sigue en ${kept.get(d.reason)?.ticket ?? 'la escalación del cliente principal'}.`
    const entry: EscalationHistoryEntry = {
      at: now.toISOString(),
      action: 'deduplicated',
      by: actor.userId,
      by_name: actor.fullName,
      from_status: d.status as EscalationStatus,
      to_status: 'closed',
      note,
    }
    await tx
      .update(escalations)
      .set({
        status: 'closed',
        closedAt: now,
        resolutionNotes: d.notes ? `${d.notes}\n\n${note}` : note,
        history: sql`${escalations.history} || ${JSON.stringify([entry])}::jsonb`,
      })
      .where(eq(escalations.id, d.id))
  }
  await tx.update(escalations).set({ leadId: target.id }).where(eq(escalations.leadId, source.id))
  for (const d of dups) {
    await publishEvent(tx, actor.tenantId, 'escalation.updated', {
      id: d.id,
      status: 'closed',
      assignedTo: d.assignedTo,
    })
  }
  return dups.map((d) => d.id)
}

async function moveViews(tx: Tx, target: LeadRow, source: LeadRow) {
  await tx.execute(sql`
    update public.lead_property_views t
    set notes = case when t.notes is null or t.notes = '' then s.notes
                     else t.notes || E'\n\n' || s.notes end
    from public.lead_property_views s
    where t.lead_id = ${target.id}::uuid and s.lead_id = ${source.id}::uuid
      and s.property_id = t.property_id and s.notes is not null and s.notes <> ''
      and s.notes is distinct from t.notes`)
  await tx.execute(sql`
    update public.lead_property_views v set lead_id = ${target.id}::uuid
    where v.lead_id = ${source.id}::uuid and not exists (
      select 1 from public.lead_property_views t
      where t.lead_id = ${target.id}::uuid and t.property_id = v.property_id)`)
}

/** Requiere las conversaciones YA movidas (el trigger exige que la de la evidencia sea del lead). */
async function moveCloseSuggestions(tx: Tx, actor: MergeActor, target: LeadRow, source: LeadRow) {
  const pending = await tx
    .select()
    .from(leadCloseSuggestions)
    .where(
      and(
        inArray(leadCloseSuggestions.leadId, [target.id, source.id]),
        eq(leadCloseSuggestions.status, 'pending'),
      ),
    )
    .for('update')
  const tp = pending.find((s) => s.leadId === target.id)
  const sp = pending.find((s) => s.leadId === source.id)
  const at = (s: typeof leadCloseSuggestions.$inferSelect) =>
    (s.evidenceAt ?? s.createdAt).getTime()
  let dismiss: string | null = null
  if (sp && isClosingStatus(target.status)) dismiss = sp.id
  else if (sp && tp) dismiss = at(sp) > at(tp) ? tp.id : sp.id
  // Primero se descarta (índice único de pendiente por lead) y luego se mueve.
  if (dismiss) {
    await tx
      .update(leadCloseSuggestions)
      .set({ status: 'dismissed', resolvedBy: actor.userId, resolvedAt: new Date() })
      .where(eq(leadCloseSuggestions.id, dismiss))
  }
  const moved = await tx
    .update(leadCloseSuggestions)
    .set({ leadId: target.id })
    .where(eq(leadCloseSuggestions.leadId, source.id))
    .returning({ id: leadCloseSuggestions.id })
  return { moved: moved.length, dismissed: dismiss ? [dismiss] : [] }
}

export async function relinkMergedLead(
  tx: Tx,
  actor: MergeActor,
  target: LeadRow,
  source: LeadRow,
): Promise<MergeRelinked> {
  const escalationsDeduplicated = await moveEscalations(tx, actor, target, source)
  await moveViews(tx, target, source)
  // las notas del equipo (con su autor y fecha) pasan al lead que queda.
  await tx.update(leadNotes).set({ leadId: target.id }).where(eq(leadNotes.leadId, source.id))
  const suggestions = await moveCloseSuggestions(tx, actor, target, source)
  const requests = await tx
    .update(dataSubjectRequests)
    .set({ leadId: target.id })
    .where(eq(dataSubjectRequests.leadId, source.id))
    .returning({ id: dataSubjectRequests.id })
  // Antes de re-apuntar los alias: las del fusionado y las de quienes se le habían unido.
  const consents = await tx
    .select({ id: consentRecords.id })
    .from(consentRecords)
    .where(leadConsentsWhere(source.id))
  return {
    escalationsDeduplicated,
    closeSuggestionsMoved: suggestions.moved,
    closeSuggestionsDismissed: suggestions.dismissed,
    dataRequests: requests.map((r) => r.id),
    consents: consents.map((c) => c.id),
  }
}
