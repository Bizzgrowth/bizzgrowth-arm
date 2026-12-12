import {
  bogotaDate,
  type ChannelType,
  type LeadStatus,
  type LeadSuppressResult,
} from '@inmobiliaria/contracts'
import { and, count, eq, inArray, isNotNull, notInArray, or, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import {
  appointments,
  consentRecords,
  conversations,
  dataSubjectRequests,
  escalationAttachments,
  escalations,
  leadMerges,
  leads,
  messages,
  monitorProcessLogs,
  notificationLogs,
  pendingMessages,
} from '../../db/schema'
import type { StorageService } from '../../integrations/storage'
import { audit } from '../../lib/audit'
import { emitDomainEvent } from '../../lib/domain-events'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { publishEvent } from '../../realtime/hub'
import { recordConsent } from '../consents/record'
import { leadConsentsWhere } from '../consents/subjects'
import { queueAvatarPurge } from '../inbox/avatar-cleanup'
import { type ContactIdentity, leadIdentities } from './contact-hash'
import { upsertExclusion } from './exclusion'

/*
 * SUPRESIÓN DE LOS DATOS DE UN TITULAR (; Ley 1581 art. 8 lit. e y art. 15; Decreto 1377
 * art. 9). Solo administradores (`leads:delete`), con confirmación escrita (`SUPRIMIR`), en UNA
 * transacción con RLS.
 *
 *  Se borra: el lead (y en cascada conversaciones, mensajes, contexto y memoria del asistente,
 *  citas, escalaciones y sus adjuntos, vistas de inmuebles, sugerencias de cierre y alias de
 *  fusión), las trazas con su teléfono o su texto (monitor, cola de reintentos, avisos enviados
 *  al cliente), la IP y el navegador de sus autorizaciones y las notas de sus solicitudes; los
 *  ARCHIVOS (fotos, audios, documentos) se borran del almacenamiento por el outbox
 *  (`lead.suppressed`, con reintentos) después de confirmar la transacción.
 *
 *  Se conserva, SIN datos personales: la prueba de sus autorizaciones y de la supresión
 *  (`consent_records`: versión y huella del texto, fecha y canal), sus solicitudes (tipo, fechas,
 *  estado y respuesta), la HUELLA de cada identidad en `excluded_contacts` (para no volver a
 *  escribirle) y la auditoría (cadena de hash inalterable, que registra quién suprimió).
 */

export interface SuppressDeps {
  storage: Pick<StorageService, 'keyFromUrl'>
  hashKeys: readonly Buffer[]
}

/** Claves de almacenamiento privadas del tenant que se pueden borrar (nunca fotos de inmuebles). */
function deletableKeys(storage: SuppressDeps['storage'], tenantId: string, urls: string[]) {
  const keys = new Set<string>()
  for (const url of urls) {
    const key = storage.keyFromUrl(url)
    if (key?.startsWith(`${tenantId}/whatsapp/`) || key?.startsWith(`${tenantId}/escalations/`))
      keys.add(key)
  }
  return [...keys]
}

/** URL de un mensaje: archivo original, versiones derivadas e imagen del enlace. */
function messageFileUrls(m: { mediaUrl: string | null; media: unknown; details: unknown }) {
  const out: string[] = []
  if (m.mediaUrl) out.push(m.mediaUrl)
  const media = (m.media ?? {}) as Record<string, unknown>
  for (const k of ['url', 'previewUrl', 'thumbUrl', 'posterUrl', 'playUrl', 'sendUrl']) {
    const v = media[k]
    if (typeof v === 'string' && v) out.push(v)
  }
  const preview = ((m.details ?? {}) as { linkPreview?: { imageUrl?: unknown } }).linkPreview
  if (typeof preview?.imageUrl === 'string' && preview.imageUrl) out.push(preview.imageUrl)
  return out
}

async function collect(tx: Tx, lead: typeof leads.$inferSelect) {
  const convIds = (
    await tx
      .select({ id: conversations.id })
      .from(conversations)
      .where(eq(conversations.leadId, lead.id))
  ).map((c) => c.id)
  const [msgCount] = convIds.length
    ? await tx
        .select({ n: count() })
        .from(messages)
        .where(inArray(messages.conversationId, convIds))
    : [{ n: 0 }]
  // TODOS los archivos de sus conversaciones (del cliente y los que le envió el equipo) con
  // sus versiones derivadas (vista previa, miniatura, póster, audio/video web, lo enviado al canal)
  // y la imagen de la vista previa de enlaces. El texto, las ediciones y lo eliminado
  // (`message_revisions`) se borran en cascada con los mensajes.
  const media = convIds.length
    ? await tx
        .select({ mediaUrl: messages.mediaUrl, media: messages.media, details: messages.details })
        .from(messages)
        .where(
          and(
            inArray(messages.conversationId, convIds),
            or(
              isNotNull(messages.mediaUrl),
              isNotNull(messages.media),
              isNotNull(messages.details),
            ),
          ),
        )
    : []
  const own = new Set(media.flatMap(messageFileUrls))
  // Un archivo REENVIADO a otro chat (misma URL) también es de esa conversación: no se rompe.
  const shared = own.size
    ? await tx
        .select({ mediaUrl: messages.mediaUrl, media: messages.media, details: messages.details })
        .from(messages)
        .where(
          and(
            notInArray(messages.conversationId, convIds),
            or(
              inArray(messages.mediaUrl, [...own]),
              inArray(sql<string>`${messages.media}->>'url'`, [...own]),
            ),
          ),
        )
    : []
  for (const url of shared.flatMap(messageFileUrls)) own.delete(url)
  const escIds = (
    await tx.select({ id: escalations.id }).from(escalations).where(eq(escalations.leadId, lead.id))
  ).map((e) => e.id)
  const attachments = escIds.length
    ? await tx
        .select({ url: escalationAttachments.fileUrl })
        .from(escalationAttachments)
        .where(inArray(escalationAttachments.escalationId, escIds))
    : []
  const [apptCount] = await tx
    .select({ n: count() })
    .from(appointments)
    .where(eq(appointments.leadId, lead.id))
  const merges = await tx.select().from(leadMerges).where(eq(leadMerges.primaryLeadId, lead.id))
  return {
    conversations: convIds.length,
    messages: msgCount?.n ?? 0,
    escalations: escIds.length,
    appointments: apptCount?.n ?? 0,
    urls: [...own, ...attachments.map((r) => r.url)].filter((u): u is string => Boolean(u)),
    merges,
  }
}

/** Identidades del lead y de los clientes fusionados con él (sin repetir). */
function identitiesOf(
  lead: typeof leads.$inferSelect,
  merges: (typeof leadMerges.$inferSelect)[],
): ContactIdentity[] {
  const all = [
    ...leadIdentities(lead),
    ...merges.flatMap((m) =>
      leadIdentities({
        channel: m.channel as ChannelType,
        phone: m.phone,
        channelUserId: m.channelUserId,
        whatsappLid: m.whatsappLid,
        whatsappBsuid: m.whatsappBsuid,
      }),
    ),
  ]
  const seen = new Set<string>()
  return all.filter((i) => {
    const k = `${i.channel}:${i.id}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

/** Borra las trazas operativas con el teléfono, el id o el texto del cliente. */
async function deleteTraces(tx: Tx, leadId: string, ids: string[]): Promise<number> {
  const logs = await tx
    .delete(monitorProcessLogs)
    .where(
      or(
        eq(monitorProcessLogs.leadId, leadId),
        ids.length ? inArray(monitorProcessLogs.phone, ids) : undefined,
      ),
    )
    .returning({ id: monitorProcessLogs.id })
  const pending = await tx
    .delete(pendingMessages)
    .where(
      or(
        eq(pendingMessages.leadId, leadId),
        ids.length ? inArray(pendingMessages.phone, ids) : undefined,
      ),
    )
    .returning({ id: pendingMessages.id })
  const notices = ids.length
    ? await tx
        .delete(notificationLogs)
        .where(
          and(
            eq(notificationLogs.recipientType, 'client'),
            inArray(notificationLogs.recipientPhone, ids),
          ),
        )
        .returning({ id: notificationLogs.id })
    : []
  return logs.length + pending.length + notices.length
}

export async function suppressLead(
  scope: Scope,
  deps: SuppressDeps,
  leadId: string,
): Promise<LeadSuppressResult> {
  const tenantId = scope.auth.tenant.id
  const today = bogotaDate(new Date())
  return scope.db.run(async (tx) => {
    const [lead] = await tx.select().from(leads).where(eq(leads.id, leadId)).for('update')
    if (!lead) throw errors.notFound('Lead')
    const found = await collect(tx, lead)
    const identities = identitiesOf(lead, found.merges)

    for (const identity of identities) {
      await upsertExclusion(tx, {
        tenantId,
        identity,
        keys: deps.hashKeys,
        source: 'suppression',
        name: null,
        reason: `Datos suprimidos (Ley 1581) el ${today}`,
        createdBy: scope.auth.userId,
      })
    }
    const traces = await deleteTraces(
      tx,
      leadId,
      identities.map((i) => i.id),
    )
    // Prueba de la autorización sin datos personales (el guarda de 0201 solo admite esto).
    await tx
      .update(consentRecords)
      .set({ ip: null, userAgent: null })
      .where(
        and(
          // también las de los clientes que se le unieron (alias de `lead_merges`).
          leadConsentsWhere(leadId),
          or(isNotNull(consentRecords.ip), isNotNull(consentRecords.userAgent)),
        ),
      )
    // Solicitudes: quedan como prueba del trámite, sin notas; las abiertas se cierran.
    await tx
      .update(dataSubjectRequests)
      .set({ notes: null })
      .where(eq(dataSubjectRequests.leadId, leadId))
    await tx
      .update(dataSubjectRequests)
      .set({
        status: 'closed',
        closedAt: new Date(),
        closedBy: scope.auth.userId,
        resolution: `Datos del titular suprimidos el ${today}.`,
      })
      .where(and(eq(dataSubjectRequests.leadId, leadId), eq(dataSubjectRequests.status, 'open')))
    await recordConsent(tx, {
      tenantId,
      subjectType: 'lead',
      subjectId: leadId,
      purpose: 'data_suppression',
      channel: 'panel',
      declaredBy: scope.auth.userId,
    })

    const files = deletableKeys(deps.storage, tenantId, found.urls)
    // su foto de perfil (carpeta `contact-avatars/<lead>/`) también se borra.
    await queueAvatarPurge(tx, tenantId, [leadId])
    await tx.delete(leads).where(eq(leads.id, leadId))
    await emitDomainEvent(tx, tenantId, 'lead.suppressed', { leadId, files })
    const removed = {
      conversations: found.conversations,
      messages: found.messages,
      appointments: found.appointments,
      escalations: found.escalations,
      files: files.length,
      traces,
    }
    // Sin datos personales en la auditoría: solo qué se borró.
    await audit(tx, scope, {
      action: 'lead.suppressed',
      entity: 'lead',
      entityId: leadId,
      diff: { ...removed, excludedIdentities: identities.length },
    })
    await publishEvent(tx, tenantId, 'lead.updated', {
      id: leadId,
      status: lead.status as LeadStatus,
    })
    return {
      leadId,
      suppressed: true as const,
      removed,
      excludedIdentities: identities.length,
    }
  })
}
