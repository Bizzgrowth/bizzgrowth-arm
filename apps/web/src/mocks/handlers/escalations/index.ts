import type {
  EscalationAttachment,
  EscalationCategory,
  EscalationPriority,
  RealtimeEvent,
} from '@inmobiliaria/contracts'
import { delay, type HttpHandler, http, sse } from 'msw'
import {
  apiError,
  hoursAgo,
  json,
  MOCK_TENANT_ID,
  mockSessionUser,
  paginate,
  requireWriter,
  uuid,
  v1,
} from '../shared-b'
import { findMockUser } from '../users'
import { conversations, leads, make, properties } from './factory'
import {
  actor,
  createLiveEscalation,
  find,
  invalidState,
  PRIORITY_ORDER,
  push,
  store,
  ticket,
  toDetail,
  toListItem,
} from './store'

/**
 * Escalaciones de demostración (estado en memoria) + flujo SSE `/v1/events` que crea una
 * escalación nueva cada ~45 s para ver la inserción animada y el toast en vivo.
 */

export { escalationCounts, recentEscalations } from './store'

type EventMap = { message: unknown; 'escalation.created': RealtimeEvent }

export const escalationsHandlers: HttpHandler[] = [
  sse<EventMap>(v1('/events'), ({ client }) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const schedule = (ms: number) => {
      timer = setTimeout(() => {
        const e = createLiveEscalation()
        const event: RealtimeEvent = {
          id: uuid(),
          type: 'escalation.created',
          tenantId: MOCK_TENANT_ID,
          at: new Date().toISOString(),
          data: {
            id: e.id,
            ticketNumber: ticket(e.ticket),
            priority: e.priority,
            reason: e.reason,
            leadId: e.leadId,
          },
        }
        try {
          client.send({ id: event.id, event: 'escalation.created', data: event })
          schedule(45_000)
        } catch {
          if (timer) clearTimeout(timer)
        }
      }, ms)
    }
    schedule(15_000)
  }),

  http.get(v1('/escalations'), async ({ request }) => {
    await delay(220)
    const url = new URL(request.url)
    const statuses = url.searchParams.get('status')?.split(',').filter(Boolean) ?? []
    const priority = url.searchParams.get('priority')
    const assigned = url.searchParams.get('assignedTo')
    const category = url.searchParams.get('problemCategory')
    const propertyId = url.searchParams.get('propertyId')
    const search = url.searchParams.get('search')?.toLowerCase().trim() ?? ''
    const sort = url.searchParams.get('sort') ?? 'createdAt'
    const me = mockSessionUser()?.id
    const items = store
      .filter(
        (e) =>
          (statuses.length === 0 || statuses.includes(e.status)) &&
          (!priority || e.priority === priority) &&
          (!category || e.problemCategory === category) &&
          (!propertyId || e.propertyId === propertyId) &&
          (!assigned ||
            (assigned === 'me'
              ? e.assignedTo === me
              : assigned === 'unassigned'
                ? e.assignedTo === null
                : e.assignedTo === assigned)),
      )
      .map(toListItem)
      .filter(
        (e) =>
          !search ||
          [e.ticketNumber, e.reason, e.reasonDetail, e.reporterName, e.lead?.name]
            .filter(Boolean)
            .some((s) => String(s).toLowerCase().includes(search)),
      )
      .sort((a, b) =>
        sort === 'priority'
          ? PRIORITY_ORDER[b.priority] - PRIORITY_ORDER[a.priority] ||
            b.createdAt.localeCompare(a.createdAt)
          : b.createdAt.localeCompare(a.createdAt),
      )
    return json(paginate(items, url))
  }),

  // Nueva escalación desde el panel (E-1): luego la web sube las fotos como adjuntos.
  http.post(v1('/escalations'), async ({ request }) => {
    const denied = requireWriter()
    if (denied) return denied
    const body = (await request.json()) as {
      propertyId?: string | null
      leadId?: string | null
      reason?: string
      reasonDetail?: string | null
      problemCategory?: EscalationCategory | null
      priority?: EscalationPriority
      reporterName?: string | null
    }
    if (!body.reason || body.reason.trim().length < 5) {
      return apiError(400, 'VALIDATION_ERROR', 'La descripción del problema es obligatoria')
    }
    if (!body.propertyId && !body.leadId) {
      return apiError(400, 'VALIDATION_ERROR', 'Indica el inmueble o el lead relacionado')
    }
    const leadIdx = leads.findIndex((l) => l.id === body.leadId)
    const propertyIdx = properties.findIndex((p) => p.id === body.propertyId)
    const e = make({
      leadIdx: leadIdx >= 0 ? leadIdx : null,
      propertyIdx: propertyIdx >= 0 ? propertyIdx : null,
      reason: body.reason.trim(),
      reasonDetail: body.reasonDetail ?? undefined,
      category: body.problemCategory ?? null,
      priority: body.priority ?? 'normal',
      status: 'open',
      origin: 'manual',
      minutesAgo: 0,
    })
    if (propertyIdx < 0 && body.propertyId) e.propertyId = body.propertyId
    if (body.reporterName) e.reporterName = body.reporterName
    store.unshift(e)
    await delay(300)
    return json({ ...toDetail(e), deduplicated: false }, 201)
  }),

  http.get(v1('/escalations/:id'), async ({ params }) => {
    await delay(200)
    const e = find(String(params.id))
    return e ? json(toDetail(e)) : apiError(404, 'NOT_FOUND', 'Escalación no encontrada')
  }),

  http.patch(v1('/escalations/:id'), async ({ params, request }) => {
    const denied = requireWriter()
    if (denied) return denied
    const e = find(String(params.id))
    if (!e) return apiError(404, 'NOT_FOUND', 'Escalación no encontrada')
    const body = (await request.json()) as { priority?: EscalationPriority }
    if (body.priority && body.priority !== e.priority) {
      const raised = PRIORITY_ORDER[body.priority] > PRIORITY_ORDER[e.priority]
      e.priority = body.priority
      push(e, {
        action: raised ? 'priority_raised' : 'updated',
        changes: { priority: body.priority },
      })
    }
    await delay(250)
    return json(toDetail(e))
  }),

  http.post(v1('/escalations/:id/assign'), async ({ params, request }) => {
    const denied = requireWriter()
    if (denied) return denied
    const e = find(String(params.id))
    if (!e) return apiError(404, 'NOT_FOUND', 'Escalación no encontrada')
    if (e.status !== 'open' && e.status !== 'in_progress') {
      return invalidState('Solo se pueden asignar escalaciones abiertas o en gestión')
    }
    const body = (await request.json().catch(() => ({}))) as { userId?: string }
    const target = body.userId ?? actor().id
    const from = e.status
    e.assignedTo = target
    e.assignedAt = new Date().toISOString()
    e.status = 'in_progress'
    push(e, {
      action: 'assigned',
      from_status: from,
      to_status: 'in_progress',
      note: body.userId ? `Asignada a ${findMockUser(target)?.fullName ?? 'otro usuario'}` : null,
    })
    await delay(350)
    return json(toDetail(e))
  }),

  http.post(v1('/escalations/:id/resolve'), async ({ params, request }) => {
    const denied = requireWriter()
    if (denied) return denied
    const e = find(String(params.id))
    if (!e) return apiError(404, 'NOT_FOUND', 'Escalación no encontrada')
    if (e.status !== 'in_progress' && e.status !== 'open') {
      return invalidState('Solo se pueden resolver escalaciones abiertas o en gestión')
    }
    const body = (await request.json()) as { resolutionNotes?: string; unpauseBot?: boolean }
    const note = body.resolutionNotes?.trim() || null
    const from = e.status
    e.status = 'resolved'
    e.resolvedAt = new Date().toISOString()
    e.resolutionNotes = note
    if (body.unpauseBot) e.botPaused = false
    push(e, { action: 'resolved', from_status: from, to_status: 'resolved', note })
    await delay(400)
    return json(toDetail(e))
  }),

  http.post(v1('/escalations/:id/close'), async ({ params, request }) => {
    const denied = requireWriter()
    if (denied) return denied
    const e = find(String(params.id))
    if (!e) return apiError(404, 'NOT_FOUND', 'Escalación no encontrada')
    if (e.status !== 'resolved') return invalidState('Solo se cierran escalaciones resueltas')
    const body = (await request.json()) as { resolutionNotes: string }
    e.status = 'closed'
    e.closedAt = new Date().toISOString()
    push(e, {
      action: 'closed',
      from_status: 'resolved',
      to_status: 'closed',
      note: body.resolutionNotes,
    })
    await delay(300)
    return json(toDetail(e))
  }),

  http.post(v1('/escalations/:id/reopen'), async ({ params, request }) => {
    const denied = requireWriter()
    if (denied) return denied
    const e = find(String(params.id))
    if (!e) return apiError(404, 'NOT_FOUND', 'Escalación no encontrada')
    if (e.status !== 'resolved' && e.status !== 'closed') {
      return invalidState('Solo se reabren escalaciones resueltas o cerradas')
    }
    const body = (await request.json()) as { note: string }
    const from = e.status
    e.status = 'open'
    e.assignedTo = null
    e.assignedAt = null
    e.resolvedAt = null
    e.closedAt = null
    e.botPaused = true
    push(e, { action: 'reopened', from_status: from, to_status: 'open', note: body.note })
    await delay(300)
    return json(toDetail(e))
  }),

  http.post(v1('/escalations/:id/notes'), async ({ params, request }) => {
    const denied = requireWriter()
    if (denied) return denied
    const e = find(String(params.id))
    if (!e) return apiError(404, 'NOT_FOUND', 'Escalación no encontrada')
    const body = (await request.json()) as { note: string }
    push(e, { action: 'note', note: body.note })
    await delay(250)
    return json(toDetail(e))
  }),

  http.post(v1('/escalations/:id/attachments'), async ({ params, request }) => {
    const denied = requireWriter()
    if (denied) return denied
    const e = find(String(params.id))
    if (!e) return apiError(404, 'NOT_FOUND', 'Escalación no encontrada')
    const form = await request.formData()
    const file = form.get('file')
    if (!(file instanceof File)) return apiError(400, 'VALIDATION_ERROR', 'Falta el archivo')
    if (file.size > 10 * 1024 * 1024) {
      return apiError(413, 'PAYLOAD_TOO_LARGE', 'El archivo supera 10 MB')
    }
    // En el mock el archivo se devuelve como data URL (no hay almacenamiento).
    const bytes = new Uint8Array(await file.arrayBuffer())
    let binary = ''
    for (const b of bytes) binary += String.fromCharCode(b)
    const att: EscalationAttachment = {
      id: uuid(),
      escalationId: e.id,
      fileUrl: `data:${file.type};base64,${btoa(binary)}`,
      mimeType: file.type || null,
      sizeBytes: file.size,
      uploadedBy: actor().id,
      createdAt: new Date().toISOString(),
    }
    e.attachments.push(att)
    push(e, { action: 'attachment_added' })
    await delay(600)
    return json(att, 201)
  }),

  http.delete(v1('/escalations/:id/attachments/:attachmentId'), async ({ params }) => {
    const denied = requireWriter()
    if (denied) return denied
    const e = find(String(params.id))
    if (!e) return apiError(404, 'NOT_FOUND', 'Escalación no encontrada')
    e.attachments = e.attachments.filter((a) => a.id !== params.attachmentId)
    push(e, { action: 'attachment_removed' })
    await delay(250)
    return json({ id: String(params.attachmentId), deleted: true })
  }),

  http.get(v1('/conversations/:id/messages'), async ({ params }) => {
    await delay(260)
    const items = conversations.get(String(params.id))
    if (!items) return apiError(404, 'NOT_FOUND', 'Conversación no encontrada')
    return json({ items, nextBefore: null })
  }),

  http.post(v1('/conversations/:id/bot/resume'), async ({ params }) => {
    const e = store.find((x) => x.conversationId === params.id)
    if (!e) return apiError(404, 'NOT_FOUND', 'Conversación no encontrada')
    e.botPaused = false
    await delay(200)
    return json({
      id: e.conversationId,
      tenantId: MOCK_TENANT_ID,
      leadId: e.leadId,
      status: 'active',
      botPaused: false,
      botPausedAt: null,
      botPausedReason: null,
      startedAt: e.createdAt,
      endedAt: null,
      lastMessageAt: hoursAgo(1),
      messageCount: conversations.get(e.conversationId ?? '')?.length ?? 0,
      createdAt: e.createdAt,
      updatedAt: new Date().toISOString(),
    })
  }),
]
