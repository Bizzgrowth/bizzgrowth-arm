import type {
  LeadChannel,
  LeadMergeCounts,
  LeadMergeHistoryItem,
  LeadMergePreview,
  LeadMergeResult,
  LeadMergeSide,
  LeadStatus,
} from '@inmobiliaria/contracts'
import { and, desc, eq, inArray } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { leadMerges, leads, users } from '../../db/schema'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { actorOfScope } from './merge-actor'
import { CHANNEL_LABEL, countMoves, mergeLeadRows } from './merge-core'

export { mergeProfiles } from './merge-core'

/*
 * Fusión MANUAL de leads: un cliente que escribió por WhatsApp y por Instagram (o
 * Messenger) aparece como dos leads (decisión de INTEGRACIONES §15.1: nunca se fusionan solos).
 * Un administrador los une desde el panel, con vista previa y confirmación explícita.
 *
 * En UNA transacción (RLS del tenant, permiso leads:delete):
 *  1. Bloquea los dos leads (`FOR UPDATE`) y valida: mismo tenant (RLS), distintos.
 *  2. Mueve al principal: conversaciones (con sus mensajes y contexto), citas, cola de reintentos
 *     y, en `merge-relink.ts`, escalaciones (la abierta duplicada por el mismo motivo se
 *     cierra), propiedades vistas (sin duplicar la misma propiedad), sugerencias de cierre (una
 *     sola pendiente) y solicitudes de los titulares. Las autorizaciones (evidencia inmutable)
 *     no se tocan: el principal las ve por el alias.
 *  3. Memoria del asistente (`lead_memory`): perfil unido sin pérdida (listas sin repetir; el
 *     principal gana en lo escalar si ya lo tiene) y resumen concatenado. Si alguno no tenía todo
 *     resumido, `summarized_through` queda en lo menor (puede re-resumirse algo, nunca se pierde).
 *  4. Datos del lead: nombre/correo/teléfono/@usuario si el principal no los tiene, etiquetas y
 *     propiedades vistas unidas, notas concatenadas, puntaje máximo; el estado y el asesor del
 *     principal se conservan.
 *  5. Alias (`lead_merges`): la identidad de canal del fusionado apunta al principal (y las
 *     fusiones anteriores del fusionado también), así su próximo mensaje llega al mismo lead.
 *     la identidad de WhatsApp (teléfono, LID, BSUID) que el principal no tenía pasa a él.
 *  6. Borra el lead fusionado, audita `lead.merged` (con lo re-vinculado: ids de autorizaciones,
 *     solicitudes, sugerencias descartadas y escalaciones cerradas por duplicadas) y avisa en
 *     tiempo real. Sin evento de dominio: no hay `lead.merged` en el catálogo de webhooks y la
 *     fusión no cambia el estado del principal.
 */

type LeadRow = typeof leads.$inferSelect

function side(l: LeadRow): LeadMergeSide {
  return {
    id: l.id,
    name: l.name,
    phone: l.phone,
    channel: l.channel as LeadChannel,
    channelHandle: l.channelHandle,
    status: l.status as LeadStatus,
    score: l.score,
    createdAt: l.createdAt.toISOString(),
    lastContactAt: l.lastContactAt?.toISOString() ?? null,
  }
}

async function loadPair(tx: Tx, targetId: string, sourceId: string, lock: boolean) {
  if (targetId === sourceId)
    throw errors.badRequest('Elige otro cliente: no se puede unir consigo mismo')
  const q = tx
    .select()
    .from(leads)
    .where(inArray(leads.id, [targetId, sourceId]))
  const rows = lock ? await q.for('update') : await q
  const target = rows.find((r) => r.id === targetId)
  const source = rows.find((r) => r.id === sourceId)
  // Recurso ajeno o inexistente: el mismo 404 (RLS ya oculta los de otro tenant).
  if (!target || !source) throw errors.notFound('Lead')
  return { target, source }
}

function warningsFor(target: LeadRow, source: LeadRow): string[] {
  const out: string[] = []
  if (target.channel === source.channel && target.channel !== 'whatsapp') {
    out.push(
      `Los dos escribieron por ${CHANNEL_LABEL[target.channel as LeadChannel]} con cuentas distintas.`,
    )
  }
  if (target.channel === 'whatsapp' && source.channel === 'whatsapp') {
    out.push(
      'Los dos son de WhatsApp con números distintos: el Empleado IA atenderá ambos números como este cliente.',
    )
  }
  if (target.phone && source.phone && target.phone !== source.phone) {
    out.push(
      `Teléfonos distintos (${target.phone} y ${source.phone}): se conserva el del cliente principal.`,
    )
  }
  if (target.assignedTo && source.assignedTo && target.assignedTo !== source.assignedTo) {
    out.push('Tienen asesores asignados distintos: se conserva el del cliente principal.')
  }
  if (target.status !== source.status) {
    out.push(`Estados distintos: se conserva "${target.status}" del cliente principal.`)
  }
  return out
}

export async function previewMerge(
  scope: Scope,
  targetId: string,
  sourceId: string,
): Promise<LeadMergePreview> {
  return scope.db.read(async (tx) => {
    const { target, source } = await loadPair(tx, targetId, sourceId, false)
    return {
      target: side(target),
      source: side(source),
      moves: await countMoves(tx, target, source),
      warnings: warningsFor(target, source),
    }
  })
}

export async function mergeLeads(
  scope: Scope,
  targetId: string,
  sourceId: string,
): Promise<LeadMergeResult> {
  return scope.db.run(async (tx) => {
    const { target, source } = await loadPair(tx, targetId, sourceId, true)
    const { moved } = await mergeLeadRows(tx, actorOfScope(scope), target, source)
    return { leadId: target.id, mergedLeadId: source.id, moved }
  })
}

export async function listMerges(scope: Scope, leadId: string): Promise<LeadMergeHistoryItem[]> {
  return scope.db.read(async (tx) => {
    const [lead] = await tx.select({ id: leads.id }).from(leads).where(eq(leads.id, leadId))
    if (!lead) throw errors.notFound('Lead')
    const rows = await tx
      .select({ m: leadMerges, by: users.fullName })
      .from(leadMerges)
      .leftJoin(users, eq(users.id, leadMerges.mergedBy))
      .where(and(eq(leadMerges.primaryLeadId, leadId)))
      .orderBy(desc(leadMerges.createdAt))
      .limit(50)
    return rows.map(({ m, by }) => ({
      id: m.id,
      mergedLeadId: m.mergedLeadId,
      mergedName: m.mergedName,
      channel: m.channel as LeadChannel,
      channelHandle: m.channelHandle,
      phone: m.phone,
      mergedBy: by ?? null,
      mergedAt: m.createdAt.toISOString(),
      moved: (m.moved ?? {}) as Partial<LeadMergeCounts>,
    }))
  })
}
