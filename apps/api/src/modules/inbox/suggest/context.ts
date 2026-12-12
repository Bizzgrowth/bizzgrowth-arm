import {
  APPOINTMENT_STATUS_LABELS,
  type AppointmentStatus,
  LEAD_STATUS_LABELS,
  type LeadStatus,
} from '@inmobiliaria/contracts'
import { and, asc, desc, eq, gte, inArray, isNull } from 'drizzle-orm'
import type { Tx } from '../../../db/client'
import {
  appointments,
  conversationContext,
  conversations,
  leadMemory,
  leadPropertyViews,
  leads,
  messages,
  properties,
} from '../../../db/schema'
import type { SuggestReplyRequest } from '../../../integrations/ai/assist'
import type { FichaLink } from '../../copilot/links'
import { ACTIVE_APPOINTMENT_STATUSES } from '../../messaging/appointments/store'

/*
 * CONTEXTO de la respuesta sugerida: SOLO datos reales de ESTE cliente (se lee como el
 * sistema del tenant, después de comprobar que el usuario ve el chat): los últimos mensajes de
 * todas sus conversaciones (sin notas internas ni lo eliminado), su ficha (sin teléfono ni notas
 * internas: el borrador es para el cliente), la memoria del Empleado IA, sus citas abiertas y los
 * inmuebles CONVERSADOS (mostrados en el chat, vistos, de sus citas o de su perfil) con los datos de
 * HOY: precio, estado y disponibilidad. Sin dirección exacta (privacidad de la ubicación).
 */

export const SUGGEST_LIMITS = { messages: 30, chars: 1500, properties: 8, appointments: 5 } as const

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v))

type MessageRow = {
  id: string
  role: string
  content: string
  senderUserId: string | null
  media: unknown
  createdAt: Date
}

/** Texto del mensaje tal como lo lee la IA: la nota de voz con su transcripción, la foto con su pie. */
export function messageText(m: Pick<MessageRow, 'content' | 'media'>): string {
  const media = (m.media ?? null) as {
    voice?: boolean
    transcript?: string | null
    caption?: string | null
    aiSummary?: string | null
  } | null
  if (media?.voice && media.transcript?.trim()) return `[nota de voz] ${media.transcript.trim()}`
  if (media?.aiSummary?.trim() && !media.voice) {
    const caption = media.caption?.trim()
    return `[adjunto: ${media.aiSummary.trim()}]${caption ? ` ${caption}` : ''}`
  }
  return m.content
}

export interface SuggestThread {
  leadId: string
  /** Último mensaje del CLIENTE (null = nunca escribió: no hay nada que responder). */
  lastClientId: string | null
  /** El último mensaje del chat es del cliente. */
  clientLast: boolean
  messages: SuggestReplyRequest['messages']
}

/** Últimos mensajes de todas las conversaciones del cliente (orden cronológico). */
export async function loadThread(tx: Tx, leadId: string): Promise<SuggestThread> {
  const rows: MessageRow[] = await tx
    .select({
      id: messages.id,
      role: messages.role,
      content: messages.content,
      senderUserId: messages.senderUserId,
      media: messages.media,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .where(
      and(
        eq(conversations.leadId, leadId),
        isNull(messages.deletedAt),
        inArray(messages.role, ['user', 'assistant']),
      ),
    )
    .orderBy(desc(messages.createdAt))
    .limit(SUGGEST_LIMITS.messages)
  const chrono = rows.reverse()
  const lastClient = [...chrono].reverse().find((m) => m.role === 'user') ?? null
  return {
    leadId,
    lastClientId: lastClient?.id ?? null,
    clientLast: chrono.at(-1)?.role === 'user',
    messages: chrono
      .map((m) => ({
        role:
          m.role === 'user'
            ? ('client' as const)
            : m.senderUserId
              ? ('advisor' as const)
              : ('assistant' as const),
        text: messageText(m).slice(0, SUGGEST_LIMITS.chars),
        at: m.createdAt.toISOString(),
      }))
      .filter((m) => m.text.trim()),
  }
}

const local = (d: Date, tz: string) =>
  d.toLocaleString('es-CO', { timeZone: tz, dateStyle: 'full', timeStyle: 'short' })

/** Ficha, memoria, citas e inmuebles conversados del cliente. */
export async function loadLeadContext(
  tx: Tx,
  a: { leadId: string; timezone: string; now: Date; link: FichaLink },
): Promise<
  Pick<SuggestReplyRequest, 'lead' | 'memory_summary' | 'profile' | 'properties' | 'appointments'>
> {
  const [lead] = await tx
    .select({
      name: leads.name,
      status: leads.status,
      preferences: leads.preferences,
      tags: leads.tags,
    })
    .from(leads)
    .where(eq(leads.id, a.leadId))
  const [memory] = await tx
    .select({ summary: leadMemory.summary, profile: leadMemory.profile })
    .from(leadMemory)
    .where(eq(leadMemory.leadId, a.leadId))
  const appts = await tx
    .select()
    .from(appointments)
    .where(
      and(
        eq(appointments.leadId, a.leadId),
        gte(appointments.scheduledAt, a.now),
        inArray(appointments.status, ACTIVE_APPOINTMENT_STATUSES),
      ),
    )
    .orderBy(asc(appointments.scheduledAt))
    .limit(SUGGEST_LIMITS.appointments)
  const shown = await tx
    .select({ ids: conversationContext.shownPropertyIds })
    .from(conversationContext)
    .innerJoin(conversations, eq(conversations.id, conversationContext.conversationId))
    .where(eq(conversations.leadId, a.leadId))
    .orderBy(desc(conversationContext.updatedAt))
  const views = await tx
    .select({ id: leadPropertyViews.propertyId })
    .from(leadPropertyViews)
    .where(eq(leadPropertyViews.leadId, a.leadId))
    .orderBy(desc(leadPropertyViews.viewedAt))
    .limit(SUGGEST_LIMITS.properties)
  const profile = (memory?.profile ?? {}) as Record<string, unknown>
  const fromProfile = (Array.isArray(profile.viewed_properties) ? profile.viewed_properties : [])
    .map((p) => (p && typeof p === 'object' ? String((p as { id?: unknown }).id ?? '') : ''))
    .filter((id) => UUID_RE.test(id))
  // Lo más concreto primero: las citas, lo último mostrado en el chat, lo visto y el perfil.
  const ordered = [
    ...appts.map((x) => x.propertyId ?? ''),
    ...shown.flatMap((s) => [...(s.ids ?? [])].reverse()),
    ...views.map((v) => v.id),
    ...fromProfile,
  ].filter((id) => UUID_RE.test(id))
  const ids = [...new Set(ordered)].slice(0, SUGGEST_LIMITS.properties)
  const rows = ids.length
    ? await tx.select().from(properties).where(inArray(properties.id, ids))
    : []
  const byId = new Map(rows.map((p) => [p.id, p]))
  const title = (id: string | null) => (id ? (byId.get(id)?.title ?? null) : null)
  return {
    lead: {
      name: lead?.name ?? null,
      status: LEAD_STATUS_LABELS[lead?.status as LeadStatus] ?? lead?.status ?? null,
      preferences: lead?.preferences ?? {},
      tags: lead?.tags ?? [],
    },
    memory_summary: memory?.summary?.slice(-4000) ?? null,
    profile,
    properties: ids.flatMap((id) => {
      const p = byId.get(id)
      if (!p) return []
      return [
        {
          code: p.propertyCode,
          title: p.title,
          type: p.propertyType,
          operation: p.operationType,
          status: p.status,
          available: p.status === 'active',
          price: num(p.price),
          rent_price: num(p.rentPrice),
          admin_fee: num(p.adminFee),
          currency: p.currency,
          bedrooms: p.bedrooms,
          bathrooms: num(p.bathrooms),
          parking_spots: p.parkingSpots,
          total_area: num(p.totalArea),
          built_area: num(p.builtArea),
          stratum: p.stratum,
          zone: p.zone,
          city: p.city,
          amenities: (p.amenities ?? []).slice(0, 12),
          url: a.link({ id: p.id, status: p.status }),
        },
      ]
    }),
    appointments: appts.map((x) => ({
      when: local(x.scheduledAt, a.timezone),
      status: APPOINTMENT_STATUS_LABELS[x.status as AppointmentStatus] ?? x.status,
      property: title(x.propertyId),
    })),
  }
}
