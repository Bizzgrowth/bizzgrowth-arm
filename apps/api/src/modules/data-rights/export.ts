import {
  type ChannelType,
  LEAD_EXPORT_FORMAT,
  type LeadExport,
  type MessageRole,
} from '@inmobiliaria/contracts'
import { asc, desc, eq, inArray } from 'drizzle-orm'
import {
  appointments,
  consentRecords,
  conversations,
  dataSubjectRequests,
  escalations,
  leadMemory,
  leadMerges,
  leadNotes,
  leadPropertyViews,
  leads,
  messages,
  properties,
} from '../../db/schema'
import { audit } from '../../lib/audit'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { toConsentRecord } from '../consents/service'
import { leadConsentsWhere } from '../consents/subjects'
import { toLead } from '../leads/mappers'
import { toDataRequest } from './requests-sql'

/*
 * Exportación de TODOS los datos de un titular (Ley 1581 art. 14: consulta). Solo
 * administradores (`leads:export`); lead ajeno o inexistente → 404. Lee con RLS y deja la
 * entrada `lead.exported` en la auditoría (sin copiar datos: solo cuántos registros salieron).
 */

/** Tope de mensajes por conversación (una conversación real no se acerca). */
const MESSAGES_PER_CONVERSATION = 20_000

const iso = (d: Date) => d.toISOString()

export async function exportLead(scope: Scope, leadId: string): Promise<LeadExport> {
  return scope.db.run(async (tx) => {
    const [lead] = await tx.select().from(leads).where(eq(leads.id, leadId))
    if (!lead) throw errors.notFound('Lead')
    const [memory] = await tx.select().from(leadMemory).where(eq(leadMemory.leadId, leadId))
    const convs = await tx
      .select()
      .from(conversations)
      .where(eq(conversations.leadId, leadId))
      .orderBy(asc(conversations.startedAt))
    const msgs = convs.length
      ? await tx
          .select()
          .from(messages)
          .where(
            inArray(
              messages.conversationId,
              convs.map((c) => c.id),
            ),
          )
          .orderBy(asc(messages.createdAt), asc(messages.id))
          .limit(MESSAGES_PER_CONVERSATION * convs.length)
      : []
    const appts = await tx
      .select({ a: appointments, title: properties.title })
      .from(appointments)
      .leftJoin(properties, eq(properties.id, appointments.propertyId))
      .where(eq(appointments.leadId, leadId))
      .orderBy(asc(appointments.scheduledAt))
    const escs = await tx
      .select()
      .from(escalations)
      .where(eq(escalations.leadId, leadId))
      .orderBy(asc(escalations.createdAt))
    const views = await tx
      .select({ v: leadPropertyViews, title: properties.title })
      .from(leadPropertyViews)
      .innerJoin(properties, eq(properties.id, leadPropertyViews.propertyId))
      .where(eq(leadPropertyViews.leadId, leadId))
      .orderBy(asc(leadPropertyViews.viewedAt))
    const merges = await tx
      .select()
      .from(leadMerges)
      .where(eq(leadMerges.primaryLeadId, leadId))
      .orderBy(asc(leadMerges.createdAt))
    const consents = await tx
      .select()
      .from(consentRecords)
      .where(leadConsentsWhere(leadId))
      .orderBy(asc(consentRecords.createdAt))
    const requests = await tx
      .select()
      .from(dataSubjectRequests)
      .where(eq(dataSubjectRequests.leadId, leadId))
      .orderBy(desc(dataSubjectRequests.createdAt))

    const notes = await tx
      .select()
      .from(leadNotes)
      .where(eq(leadNotes.leadId, leadId))
      .orderBy(asc(leadNotes.createdAt))

    const byConv = new Map<string, typeof msgs>()
    for (const m of msgs) {
      const list = byConv.get(m.conversationId) ?? []
      list.push(m)
      byConv.set(m.conversationId, list)
    }
    const out: LeadExport = {
      format: LEAD_EXPORT_FORMAT,
      generatedAt: iso(new Date()),
      controller: { id: scope.auth.tenant.id, name: scope.auth.tenant.name },
      lead: toLead(lead),
      assistantMemory: memory
        ? {
            summary: memory.summary,
            profile:
              memory.profile && typeof memory.profile === 'object' && !Array.isArray(memory.profile)
                ? (memory.profile as Record<string, unknown>)
                : {},
            updatedAt: iso(memory.updatedAt),
          }
        : null,
      teamNotes: notes.map((n) => ({
        id: n.id,
        body: n.body,
        authorName: n.authorName,
        createdAt: iso(n.createdAt),
      })),
      conversations: convs.map((c) => ({
        id: c.id,
        status: c.status,
        startedAt: iso(c.startedAt),
        endedAt: c.endedAt ? iso(c.endedAt) : null,
        messages: (byConv.get(c.id) ?? []).map((m) => ({
          id: m.id,
          role: m.role as MessageRole,
          content: m.content,
          mediaType: m.mediaType,
          mediaUrl: m.mediaUrl,
          createdAt: iso(m.createdAt),
        })),
      })),
      appointments: appts.map(({ a, title }) => ({
        id: a.id,
        propertyId: a.propertyId,
        propertyTitle: title ?? null,
        scheduledAt: iso(a.scheduledAt),
        status: a.status,
        notes: a.notes,
        createdAt: iso(a.createdAt),
      })),
      escalations: escs.map((e) => ({
        id: e.id,
        ticketNumber: e.ticketNumber,
        reason: e.reason,
        reasonDetail: e.reasonDetail,
        status: e.status,
        resolutionNotes: e.resolutionNotes,
        createdAt: iso(e.createdAt),
      })),
      propertyViews: views.map(({ v, title }) => ({
        propertyId: v.propertyId,
        propertyTitle: title,
        viewedAt: iso(v.viewedAt),
        source: v.source,
        notes: v.notes,
      })),
      linkedIdentities: merges.map((m) => ({
        channel: m.channel as ChannelType,
        phone: m.phone,
        channelHandle: m.channelHandle,
        name: m.mergedName,
        linkedAt: iso(m.createdAt),
      })),
      consents: consents.map(toConsentRecord),
      dataRequests: requests.map((r) => toDataRequest(r)),
    }
    await audit(tx, scope, {
      action: 'lead.exported',
      entity: 'lead',
      entityId: leadId,
      diff: {
        conversations: out.conversations.length,
        messages: msgs.length,
        appointments: out.appointments.length,
        escalations: out.escalations.length,
        consents: out.consents.length,
      },
    })
    return out
  })
}
