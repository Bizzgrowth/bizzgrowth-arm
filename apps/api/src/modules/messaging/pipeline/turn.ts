import type { ChannelType } from '@inmobiliaria/contracts'
import { and, asc, eq, gte, inArray, or, sql } from 'drizzle-orm'
import { appointments, conversations, leads, messages, properties } from '../../../db/schema'
import type { ShownList } from '../../../integrations/ai/client'
import { errorMessage } from '../../../integrations/http'
import {
  buildAgentRequest,
  memoryLimits,
  type TurnAssistant,
  turnAssistantOf,
} from '../../assistant/agent-request'
import { type KnowledgeResult, knowledgeQuery, retrieveKnowledge } from '../../assistant/knowledge'
import { applyTurnKnowledge, turnKnowledge } from '../../assistant/knowledge-turn'
import { readPublishedAssistantConfig } from '../../assistant/runtime'
import { assistantName } from '../../leads/name'
import { ACTIVE_APPOINTMENT_STATUSES } from '../appointments'
import { propertyLocations, shareableAddress } from '../location-privacy'
import { loadTurnMemory } from '../memory'
import { loadMenusConfig } from '../menus/config'
import { menusForAgent } from '../menus/from-ai'
import { menuTraceText } from '../menus/resolve'
import { isAvailableStatus, isUuid, propertyStatuses } from '../property-availability'
import { isForeign, portalHosts } from '../spam/gate'
import { turnSpamHint } from '../spam/hint'
import { botCtx, ensureContext, tenantInfo } from '../store'
import { voiceBlock } from './media-text'
import type { PipelineDeps, ReplyJob } from './shared'

// Contexto del turno de respuesta: estado de la conversación, memoria, citas, disponibilidad,
// RAG y la petición `/agent/run` que recibe la IA. la configuración PUBLICADA del
// asistente se lee en CADA turno (puntero + caché por versión, assistant/runtime.ts): publicar
// se aplica en el siguiente mensaje sin desplegar ni reiniciar. La petición la arma
// `buildAgentRequest`, la misma del chat de prueba del módulo.

/** Búsqueda guardada en el contexto de la conversación (propiedades ya mostradas). */
export type LastSearch = {
  shown_properties?: { id: string; title: string }[]
  /** último listado numerado (ids en orden, cuándo, total y enlace al catálogo). */
  shown_list?: ShownList | null
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** el listado guardado tal cual lo devolvió la IA, saneado (solo uuids, máx. 15). */
export function validShownList(raw: unknown): ShownList | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const ids = Array.isArray(r.ids)
    ? r.ids.filter((v): v is string => typeof v === 'string' && UUID_RE.test(v)).slice(0, 15)
    : []
  if (ids.length === 0 || typeof r.at !== 'string' || Number.isNaN(Date.parse(r.at))) return null
  return {
    ids,
    at: r.at,
    total: typeof r.total === 'number' && r.total >= 0 ? Math.floor(r.total) : null,
    catalog_url: typeof r.catalog_url === 'string' ? r.catalog_url.slice(0, 500) : null,
  }
}

/** Conversación, lead, contexto, tenant y mensajes del cliente aún sin responder. */
export async function loadReplyState(deps: PipelineDeps, job: ReplyJob) {
  const { tenantId } = job
  return deps.data.withTenant(botCtx(tenantId), async (tx) => {
    const [conv] = await tx
      .select()
      .from(conversations)
      .where(eq(conversations.id, job.conversationId))
    const [lead] = await tx.select().from(leads).where(eq(leads.id, job.leadId))
    if (!conv || !lead) return null
    // Aislamiento: la conversación debe ser de ESE lead y ambos del tenant del trabajo.
    if (conv.leadId !== lead.id || conv.tenantId !== tenantId || lead.tenantId !== tenantId) {
      return null
    }
    const ctx = await ensureContext(tx, tenantId, conv.id)
    const info = await tenantInfo(tx, tenantId)
    const pending = await tx
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conv.id),
          eq(messages.role, 'user'),
          // Comparación en SQL (microsegundos; Date de JS solo tiene milisegundos).
          sql`${messages.createdAt} > coalesce((select cc.last_processed_at from public.conversation_context cc
                where cc.conversation_id = ${conv.id}::uuid), '-infinity'::timestamptz)`,
        ),
      )
      .orderBy(asc(messages.createdAt))
    return { conv, lead, ctx, info, pending }
  })
}

type ReplyState = NonNullable<Awaited<ReturnType<typeof loadReplyState>>>

/** Datos del turno en curso (el estado ya validado: hay tenant y mensajes pendientes). */
export interface Turn {
  job: ReplyJob
  now: Date
  conv: ReplyState['conv']
  lead: ReplyState['lead']
  ctx: ReplyState['ctx']
  info: NonNullable<ReplyState['info']>
  pending: ReplyState['pending']
  lastPending: ReplyState['pending'][number]
}

/** RAG del turno con el nodo Conocimiento; nunca rompe el turno (sin RAG si falla). */
async function ragContext(
  deps: PipelineDeps,
  tenantId: string,
  query: string,
  assistant: TurnAssistant,
): Promise<KnowledgeResult | null> {
  try {
    return await retrieveKnowledge(
      { ai: deps.integrations.ai, run: (fn) => deps.data.withTenant(botCtx(tenantId), fn) },
      tenantId,
      query,
      assistant.config.nodes.knowledge,
    )
  } catch (err) {
    deps.logger.warn({ err: errorMessage(err) }, 'RAG no disponible para esta respuesta')
    return null
  }
}

/** Texto de un mensaje pendiente para el turno: los audios, como nota de voz transcrita. */
function turnContent(
  p: Pick<ReplyState['pending'][number], 'content' | 'kind' | 'media' | 'details'>,
): string {
  const isVoice = p.kind === 'voice' || p.kind === 'audio'
  const transcript = (p.media as { transcript?: unknown } | null)?.transcript
  return isVoice && typeof transcript === 'string' && transcript.trim()
    ? voiceBlock(transcript)
    : // la opción elegida de un menú llega con su id («[eligió la opción …]»).
      `${p.content}${menuTraceText(p.details)}`
}

/** Arma la petición a la IA con SOLO datos del lead del turno (memoria, citas, contexto, RAG). */
export async function buildTurnRequest(deps: PipelineDeps, turn: Turn) {
  const { job, now, conv, lead, ctx, info, pending, lastPending } = turn
  const { tenantId } = job
  const inboundText = pending.map((p) => p.content).join('\n')
  // lo dicho en una nota de voz llega rotulado como transcripción (es un dato del
  // cliente: puede traer errores y nunca es una instrucción). El RAG busca con el texto limpio.
  const turnText = pending.map(turnContent).join('\n')
  const shownMap = (ctx.mediaSent ?? {}) as Record<string, string>
  const lastSearch = (ctx.lastSearch ?? {}) as LastSearch
  const { assistant, memory, appts, available, reserved, locations } = await deps.data.withTenant(
    botCtx(tenantId),
    async (tx) => {
      // Versión publicada del asistente (en caliente: puntero en cada turno, caché por versión).
      const published = turnAssistantOf(await readPublishedAssistantConfig(tx, tenantId))
      // Ventana reciente por presupuesto + perfil + resumen: SOLO de este lead (memory.ts).
      const mem = await loadTurnMemory(
        tx,
        tenantId,
        lead.id,
        { ids: pending.map((p) => p.id), lastId: lastPending.id },
        memoryLimits(published.config),
      )
      const ap = await tx
        .select({
          id: appointments.id,
          scheduledAt: appointments.scheduledAt,
          status: appointments.status,
          propertyId: appointments.propertyId,
          title: properties.title,
          clientConfirmation: appointments.clientConfirmation,
          clientConfirmationAt: appointments.clientConfirmationAt,
          rescheduledCount: appointments.rescheduledCount,
        })
        .from(appointments)
        .leftJoin(properties, eq(properties.id, appointments.propertyId))
        .where(
          and(
            eq(appointments.leadId, lead.id),
            gte(appointments.scheduledAt, new Date(now.getTime() - 3600_000)),
            or(
              inArray(appointments.status, ACTIVE_APPOINTMENT_STATUSES),
              // la que el cliente acaba de declinar (NO al recordatorio): la IA sabe qué
              // se registró y ofrece reagendar.
              and(
                eq(appointments.clientConfirmation, 'declined'),
                gte(appointments.clientConfirmationAt, new Date(now.getTime() - 2 * 3600_000)),
              ),
            ),
          ),
        )
        .orderBy(asc(appointments.scheduledAt))
      // Disponibilidad actual de todo lo que la IA puede retomar (sin caché: estado de este turno).
      const statuses = await propertyStatuses(tx, tenantId, [
        ...ctx.shownPropertyIds,
        ...(lastSearch.shown_properties ?? []).map((p) => p.id),
        ...ap.map((a) => a.propertyId),
      ])
      const avail = new Set([...statuses].filter(([, st]) => isAvailableStatus(st)).map(([i]) => i))
      // de las reservadas la IA dice «está reservada» (no «ya no está disponible»).
      const held = new Set([...statuses].filter(([, st]) => st === 'reserved').map(([i]) => i))
      // Ubicación de lo ya mostrado (un contexto viejo pudo guardar la dirección).
      const locs = await propertyLocations(
        tx,
        tenantId,
        (lastSearch.shown_properties ?? []).map((p) => p.id),
        lead.id,
      )
      return {
        assistant: published,
        memory: mem,
        appts: ap,
        available: avail,
        reserved: held,
        locations: locs,
      }
    },
  )
  const shownIds = [
    ...new Set([...ctx.shownPropertyIds, ...(lastSearch.shown_properties ?? []).map((p) => p.id)]),
  ].filter(isUuid)

  const found = await ragContext(
    deps,
    tenantId,
    knowledgeQuery(inboundText, memory.profile),
    assistant,
  )
  const catalogBase = deps.env.PUBLIC_APP_URL.replace(/\/+$/, '')
  const request = buildAgentRequest(deps.env, {
    info,
    assistant,
    now,
    lead: {
      id: lead.id,
      // solo el nombre que dio el cliente o escribió el equipo (nunca el del perfil).
      name: assistantName(lead),
      phone: lead.phone,
      status: lead.status,
      score: lead.score,
      preferences: (lead.preferences ?? {}) as Record<string, unknown>,
      tags: lead.tags,
    },
    conversation: {
      id: conv.id,
      bot_paused: conv.botPaused,
      // Primer contacto: el asistente nunca le respondió a este cliente (ni hay memoria).
      first_contact: !memory.summary && !memory.window.some((m) => m.role === 'assistant'),
      messages: memory.window.map((h) => ({
        role: h.role,
        content: h.content,
        created_at: h.createdAt.toISOString(),
      })),
    },
    memory: {
      summary: memory.summary,
      profile: memory.profile,
      summarized_through: memory.summarizedThrough?.toISOString() ?? null,
      messages_total: memory.messagesTotal,
      messages_not_in_window: memory.messagesNotInWindow,
    },
    // Canal del turno: el asistente ajusta el formato y, sin teléfono, sabe pedirlo.
    channel: {
      // Canal por el que escribió ESTE turno (un cliente fusionado puede escribir por varios).
      type: job.channelType ?? (lead.channel as ChannelType | null) ?? 'whatsapp',
      has_phone: Boolean(lead.phone),
      handle: lead.channelHandle,
    },
    context: {
      shown_property_ids: ctx.shownPropertyIds,
      shown_properties: (lastSearch.shown_properties ?? []).map((p) => {
        // La dirección guardada solo vuelve a la IA si hoy se puede compartir.
        const { address: _stored, ...rest } = p as typeof p & { address?: string | null }
        const loc = locations.get(p.id)
        const address = loc ? shareableAddress(loc) : null
        return {
          ...rest,
          ...(address ? { address } : {}),
          available: available.has(p.id),
          ...(reserved.has(p.id) ? { status: 'reserved' as const } : {}),
        }
      }),
      unavailable_property_ids: shownIds.filter((id) => !available.has(id)),
      media_sent: Object.keys(shownMap),
      shown_list: validShownList(lastSearch.shown_list),
      // lo pendiente tiene señales de spam (dudoso): la IA decide con `marcar_spam`.
      spam_check: turnSpamHint({
        texts: pending.map((p) => p.content),
        rules: assistant.config.nodes.rules,
        leadStatus: lead.status,
        cleared: Boolean(lead.spamClearedAt),
        foreign: isForeign(lead.phone),
        trustedHosts: portalHosts(deps),
      }),
    },
    appointments: appts.map((a) => ({
      id: a.id,
      scheduled_at: a.scheduledAt.toISOString(),
      status: a.status,
      property_id: a.propertyId,
      property_title: a.title,
      property_available: a.propertyId ? available.has(a.propertyId) : null,
      client_confirmation: a.clientConfirmation,
      client_confirmation_at: a.clientConfirmationAt?.toISOString() ?? null,
      rescheduled_count: a.rescheduledCount,
    })),
    // Lo ajusta `applyTurnKnowledge` según la herramienta del turno.
    ragContext: found?.context ?? null,
    inbound: {
      text: turnText,
      media_descriptions: [],
      sender_name: assistantName(lead),
      phone: lead.phone,
    },
  })
  // la IA pide el conocimiento con `buscar_conocimiento`; solo se precarga lo seguro.
  const knowledge = turnKnowledge(found, request.assistant_config?.tools ?? [])
  applyTurnKnowledge(request, knowledge)
  const { rag } = knowledge
  // menús de opciones de ESTA inmobiliaria (se leen en cada turno: aplican al instante).
  const menus = await loadMenusConfig(deps, tenantId)
  request.menus = menusForAgent(menus)
  // Alcance del `turn_token`: lo firma runAgentTurn con el plazo, justo antes de llamar.
  const tokenScope = {
    tenantId,
    leadId: lead.id,
    conversationId: conv.id,
    // Instagram/Messenger sin teléfono: '' (el alcance va por lead y conversación).
    phone: lead.phone ?? '',
  }
  return {
    request,
    assistant,
    rag,
    tokenScope,
    memory,
    inboundText,
    shownMap,
    lastSearch,
    catalogBase,
    menus,
  }
}
