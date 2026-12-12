import type { LeadChannel, LeadMergeCounts, LeadStatus } from '@inmobiliaria/contracts'
import { eq, inArray, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import {
  appointments,
  conversations,
  leadMemory,
  leadMerges,
  leads,
  pendingMessages,
} from '../../db/schema'
import { publishEvent } from '../../realtime/hub'
import { mergeContactAvatars } from '../inbox/avatar-cleanup'
import type { MergeActor } from './merge-actor'
import { relinkMergedLead } from './merge-relink'

/*
 * Núcleo de la fusión de leads (ver la cabecera de `merge.ts`). Lo usan la fusión MANUAL del
 * panel y la AUTOMÁTICA por identidad de WhatsApp (`whatsapp-identity.ts`): el
 * mismo movimiento sin pérdida, la misma auditoría `lead.merged` y el mismo alias.
 *
 * identidad del fusionado (teléfono, LID, BSUID de WhatsApp): si el principal es de
 * WhatsApp y no la tenía, PASA al principal (así un lead que solo tenía el LID queda con el
 * número, o al revés); lo que el principal ya tenía distinto queda como alias en `lead_merges`.
 * El fusionado se borra ANTES de escribirle la identidad al principal (índices únicos).
 */

type LeadRow = typeof leads.$inferSelect

export const CHANNEL_LABEL: Record<LeadChannel, string> = {
  whatsapp: 'WhatsApp',
  instagram: 'Instagram',
  messenger: 'Messenger',
}

export async function countMoves(
  tx: Tx,
  target: LeadRow,
  source: LeadRow,
): Promise<LeadMergeCounts> {
  const n = (v: unknown) => Number(v ?? 0)
  const [c] = await tx.execute<{
    conversations: string
    messages: string
    appointments: string
    escalations: string
    views: string
    memory: boolean
  }>(sql`
    select
      (select count(*) from public.conversations where lead_id = ${source.id}::uuid) as conversations,
      (select count(*) from public.messages m join public.conversations cv on cv.id = m.conversation_id
        where cv.lead_id = ${source.id}::uuid) as messages,
      (select count(*) from public.appointments where lead_id = ${source.id}::uuid) as appointments,
      (select count(*) from public.escalations where lead_id = ${source.id}::uuid) as escalations,
      (select count(*) from public.lead_property_views v where v.lead_id = ${source.id}::uuid
        and not exists (select 1 from public.lead_property_views t
          where t.lead_id = ${target.id}::uuid and t.property_id = v.property_id)) as views,
      exists (select 1 from public.lead_memory where lead_id = ${source.id}::uuid
        and (summary is not null or profile <> '{}'::jsonb)) as memory`)
  return {
    conversations: n(c?.conversations),
    messages: n(c?.messages),
    appointments: n(c?.appointments),
    escalations: n(c?.escalations),
    propertyViews: n(c?.views),
    memory: Boolean(c?.memory),
  }
}

const isEmpty = (v: unknown) =>
  v === null ||
  v === undefined ||
  v === '' ||
  (Array.isArray(v) && v.length === 0) ||
  (typeof v === 'object' && !Array.isArray(v) && Object.keys(v as object).length === 0)

/** Une dos perfiles sin pérdida: listas sin repetir, objetos recursivos, el principal gana. */
export function mergeProfiles(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...target }
  for (const [k, sv] of Object.entries(source)) {
    const tv = out[k]
    if (isEmpty(tv)) out[k] = sv
    else if (Array.isArray(tv) && Array.isArray(sv)) {
      const seen = new Set(tv.map((x) => JSON.stringify(x)))
      out[k] = [...tv, ...sv.filter((x) => !seen.has(JSON.stringify(x)))]
    } else if (
      tv &&
      sv &&
      typeof tv === 'object' &&
      typeof sv === 'object' &&
      !Array.isArray(tv) &&
      !Array.isArray(sv)
    ) {
      out[k] = mergeProfiles(tv as Record<string, unknown>, sv as Record<string, unknown>)
    }
  }
  return out
}

async function mergeMemory(tx: Tx, tenantId: string, target: LeadRow, source: LeadRow) {
  const rows = await tx
    .select()
    .from(leadMemory)
    .where(inArray(leadMemory.leadId, [target.id, source.id]))
  const t = rows.find((r) => r.leadId === target.id)
  const s = rows.find((r) => r.leadId === source.id)
  if (!s) return
  const label = CHANNEL_LABEL[source.channel as LeadChannel] ?? source.channel
  const summary =
    t?.summary && s.summary
      ? `${t.summary}\n\n— Lo conversado antes por ${label} (cliente unido):\n${s.summary}`
      : (t?.summary ?? s.summary)
  // Sin pérdida: el mínimo de lo resumido (si a uno le faltaba resumir, se resume de nuevo).
  const through =
    t?.summarizedThrough && s.summarizedThrough
      ? new Date(Math.min(t.summarizedThrough.getTime(), s.summarizedThrough.getTime()))
      : t
        ? null
        : s.summarizedThrough
  const values = {
    summary,
    summarizedThrough: through,
    summarizedMessages: through ? (t?.summarizedMessages ?? 0) + s.summarizedMessages : 0,
    profile: mergeProfiles(
      (t?.profile ?? {}) as Record<string, unknown>,
      (s.profile ?? {}) as Record<string, unknown>,
    ),
  }
  if (t) {
    await tx.update(leadMemory).set(values).where(eq(leadMemory.leadId, target.id))
  } else {
    await tx.insert(leadMemory).values({ tenantId, leadId: target.id, ...values })
  }
}

const unionJson = (a: unknown, b: unknown): unknown[] => {
  const xs = [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]
  const seen = new Set<string>()
  return xs.filter((x) => {
    const k = JSON.stringify(x)
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

/** Nombre del cliente unido: el del principal, salvo que solo sea de perfil y el otro no. */
function nameOf(target: LeadRow, source: LeadRow) {
  const real = (l: LeadRow) => Boolean(l.name) && l.nameSource !== 'profile'
  const pick = real(target) || !real(source) ? (target.name ? target : source) : source
  return { name: pick.name, nameSource: pick.nameSource }
}

/**
 * estado más avanzado. Si el principal es un CONTACTO (aún no respondió) y el fusionado ya
 * era lead, el principal pasa a lead con la fecha, el alta (`created_at`) y la marca de plan del
 * fusionado: el uso del plan y las métricas no cambian (ese lead ya se contó) y no se emite otro
 * `lead.created`. En los demás casos no cambia nada.
 */
function leadSinceOf(target: LeadRow, source: LeadRow): Partial<LeadRow> {
  if (target.leadSince || !source.leadSince) return {}
  return { leadSince: source.leadSince, createdAt: source.createdAt, overPlan: source.overPlan }
}

/** Identidad de WhatsApp que pasa del fusionado al principal (y lo que queda de alias). */
function identityTransfer(target: LeadRow, source: LeadRow) {
  const toTarget = target.channel === 'whatsapp' && source.channel === 'whatsapp'
  const phone = !target.phone && source.phone && (toTarget || target.channel !== 'whatsapp')
  const lid = toTarget && !target.whatsappLid && Boolean(source.whatsappLid)
  const bsuid = toTarget && !target.whatsappBsuid && Boolean(source.whatsappBsuid)
  return {
    patch: {
      ...(phone ? { phone: source.phone } : {}),
      ...(lid ? { whatsappLid: source.whatsappLid } : {}),
      ...(bsuid ? { whatsappBsuid: source.whatsappBsuid } : {}),
    },
    alias: {
      // Un principal de Instagram/Messenger no se encuentra por teléfono de WhatsApp: el alias sí.
      phone: source.channel === 'whatsapp' && !(phone && toTarget) ? source.phone : null,
      whatsappLid: lid ? null : source.whatsappLid,
      whatsappBsuid: bsuid ? null : source.whatsappBsuid,
    },
  }
}

export interface MergeOutcome {
  moved: LeadMergeCounts
  lead: LeadRow
}

/** Une `source` en `target` (los dos ya bloqueados `FOR UPDATE` y del tenant del actor). */
export async function mergeLeadRows(
  tx: Tx,
  actor: MergeActor,
  target: LeadRow,
  source: LeadRow,
  /** Por qué se unieron (queda en la auditoría): `manual` o `whatsapp_identity`. */
  reason: 'manual' | 'whatsapp_identity' = 'manual',
): Promise<MergeOutcome> {
  const tenantId = actor.tenantId
  const moved = await countMoves(tx, target, source)

  await tx
    .update(conversations)
    .set({ leadId: target.id })
    .where(eq(conversations.leadId, source.id))
  await tx.update(appointments).set({ leadId: target.id }).where(eq(appointments.leadId, source.id))
  // Mensajes salientes en cola de reintento: siguen asociados al cliente (no se pierden).
  await tx
    .update(pendingMessages)
    .set({ leadId: target.id })
    .where(eq(pendingMessages.leadId, source.id))
  // Escalaciones, vistas, sugerencias y solicitudes (después de mover las conversaciones).
  const relinked = await relinkMergedLead(tx, actor, target, source)
  await mergeMemory(tx, tenantId, target, source)

  const sourceLabel = CHANNEL_LABEL[source.channel as LeadChannel] ?? source.channel
  const notes = [target.notes, source.notes ? `[Unido desde ${sourceLabel}] ${source.notes}` : null]
    .filter(Boolean)
    .join('\n\n')
  const summary = [target.conversationSummary, source.conversationSummary]
    .filter(Boolean)
    .join('\n\n')
  const lastContact = [target.lastContactAt, source.lastContactAt]
    .filter((d): d is Date => Boolean(d))
    .sort((a, b) => b.getTime() - a.getTime())[0]
  await tx
    .update(leads)
    .set({
      // gana el nombre que dio el cliente o escribió el equipo sobre el del perfil.
      ...nameOf(target, source),
      profileName: target.profileName ?? source.profileName,
      email: target.email ?? source.email,
      channelHandle: target.channelHandle ?? source.channelHandle,
      // si cualquiera de los dos ya estaba verificado, el cliente unido lo está.
      ...(!target.verifiedAt && source.verifiedAt
        ? {
            verifiedAt: source.verifiedAt,
            verifiedVia: source.verifiedVia,
            verifiedBy: source.verifiedBy,
          }
        : {}),
      // si cualquiera de los dos ya era LEAD, el cliente unido lo es.
      ...leadSinceOf(target, source),
      assignedTo: target.assignedTo ?? source.assignedTo,
      score: Math.max(target.score, source.score),
      tags: [...new Set([...target.tags, ...source.tags])],
      preferences: mergeProfiles(
        (target.preferences ?? {}) as Record<string, unknown>,
        (source.preferences ?? {}) as Record<string, unknown>,
      ),
      propertiesViewed: unionJson(target.propertiesViewed, source.propertiesViewed),
      notes: notes || null,
      conversationSummary: summary || null,
      ...(lastContact ? { lastContactAt: lastContact } : {}),
      updatedAt: new Date(),
    })
    .where(eq(leads.id, target.id))

  // Alias: fusiones anteriores del fusionado + su propia identidad → el principal.
  await tx
    .update(leadMerges)
    .set({ primaryLeadId: target.id })
    .where(eq(leadMerges.primaryLeadId, source.id))
  const identity = identityTransfer(target, source)
  // la foto del absorbido pasa al que queda si este no tiene; si tiene, se borra.
  await mergeContactAvatars(tx, tenantId, target.id, source.id)
  // Se borra ANTES de crear el alias y de pasar la identidad: así ninguna fila de `leads` y
  // `lead_merges` comparte identidad dentro de la transacción.
  await tx.delete(leads).where(eq(leads.id, source.id))
  await tx.insert(leadMerges).values({
    tenantId,
    primaryLeadId: target.id,
    mergedLeadId: source.id,
    channel: source.channel,
    channelUserId: source.channelUserId,
    channelHandle: source.channelHandle,
    contactChannelId: source.contactChannelId,
    ...identity.alias,
    mergedName: source.name,
    moved,
    mergedBy: actor.userId,
  })
  const [updated] = Object.keys(identity.patch).length
    ? await tx.update(leads).set(identity.patch).where(eq(leads.id, target.id)).returning()
    : await tx.select().from(leads).where(eq(leads.id, target.id))

  await actor.audit(tx, {
    action: 'lead.merged',
    entity: 'lead',
    entityId: target.id,
    diff: {
      mergedLeadId: source.id,
      mergedChannel: source.channel,
      mergedHandle: source.channelHandle,
      mergedName: source.name,
      reason,
      moved,
      relinked,
    },
  })
  await publishEvent(tx, tenantId, 'lead.updated', {
    id: target.id,
    status: (updated?.status ?? target.status) as LeadStatus,
  })
  await publishEvent(tx, tenantId, 'lead.updated', {
    id: source.id,
    status: source.status as LeadStatus,
  })
  return { moved, lead: updated ?? target }
}
