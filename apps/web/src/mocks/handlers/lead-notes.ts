import { type LeadNote, leadNoteInputSchema } from '@inmobiliaria/contracts'
import { type HttpHandler, HttpResponse, http } from 'msw'
import { API_BASE } from '@/lib/env'
import {
  currentMemberId,
  errorJson,
  leads,
  mockId,
  notFound,
  nowIso,
  okJson,
  team,
} from './crm-seed'
import { contactLeads } from './inbox-state'
import { mockSessionUser } from './shared-b'

/*
 * Mocks de notas del equipo con autor y fecha, y el CSV del listado de leads.
 * Mismas reglas que la API: firma quien escribe, borra su autor o un administrador, solo lectura
 * no escribe ni descarga.
 */

const v1 = (path: string) => `${API_BASE}/v1${path}`

const at = (days: number, hour: number) =>
  new Date(Date.now() - days * 86_400_000 + hour * 3_600_000).toISOString()

const notes: LeadNote[] = []
const first = leads[0]
const agent = team[1]
const admin = team[0]
if (first && agent && admin) {
  notes.push(
    {
      id: mockId(),
      leadId: first.id,
      body: 'Pidió ver primero los de Laureles; llamar después de las 6 p. m.',
      authorId: agent.id,
      authorName: agent.fullName,
      authorAvatarUrl: agent.avatarUrl,
      createdAt: at(3, 0),
    },
    {
      id: mockId(),
      leadId: first.id,
      body: 'Confirmado el presupuesto: hasta $3,5 M mensuales.',
      authorId: admin.id,
      authorName: admin.fullName,
      authorAvatarUrl: admin.avatarUrl,
      createdAt: at(1, 0),
    },
  )
}

const cell = (v: string) => {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v
  return /["\r\n;]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}

export const leadNoteHandlers: HttpHandler[] = [
  http.get(v1('/leads/export'), ({ request }) => {
    const user = mockSessionUser()
    if (user?.role === 'read_only')
      return errorJson(403, 'FORBIDDEN', 'No tienes permisos para esta acción')
    const q = new URL(request.url).searchParams
    const statuses = q.get('status')?.split(',').filter(Boolean)
    const search = q.get('search')?.toLowerCase()
    const rows = leads.filter(
      (l) =>
        !contactLeads.has(l.id) &&
        (!statuses?.length || statuses.includes(l.status)) &&
        (!q.get('source') || l.source === q.get('source')) &&
        (!search || `${l.name ?? ''} ${l.phone ?? ''}`.toLowerCase().includes(search)),
    )
    const body = [
      ['Nombre', 'Teléfono', 'Correo', 'Canal', 'Estado', 'Origen', 'Puntaje'],
      ...rows.map((l) => [
        l.name ?? '',
        l.phone ?? '',
        l.email ?? '',
        l.channel,
        l.status,
        l.source,
        String(l.score),
      ]),
    ]
      .map((r) => r.map(cell).join(';'))
      .join('\r\n')
    return new HttpResponse(`﻿${body}\r\n`, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="leads-demo.csv"',
        'X-Export-Count': String(rows.length),
        'X-Export-Total': String(rows.length),
      },
    })
  }),

  http.get(v1('/leads/:id/notes'), ({ params }) => {
    if (!leads.some((l) => l.id === params.id)) return notFound('Lead')
    const items = notes
      .filter((n) => n.leadId === params.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    return okJson({ items })
  }),

  http.post(v1('/leads/:id/notes'), async ({ params, request }) => {
    const user = mockSessionUser()
    if (user?.role === 'read_only')
      return errorJson(403, 'FORBIDDEN', 'No tienes permisos para esta acción')
    if (!leads.some((l) => l.id === params.id)) return notFound('Lead')
    const parsed = leadNoteInputSchema.safeParse(await request.json())
    if (!parsed.success) {
      return errorJson(400, 'VALIDATION_ERROR', 'Datos inválidos', parsed.error.issues)
    }
    const me = team.find((t) => t.id === currentMemberId())
    const note: LeadNote = {
      id: mockId(),
      leadId: String(params.id),
      body: parsed.data.body,
      authorId: me?.id ?? null,
      authorName: me?.fullName ?? user?.name ?? 'Equipo',
      authorAvatarUrl: me?.avatarUrl ?? null,
      createdAt: nowIso(),
    }
    notes.push(note)
    return okJson(note, 201)
  }),

  http.delete(v1('/leads/:id/notes/:noteId'), ({ params }) => {
    const user = mockSessionUser()
    if (user?.role === 'read_only')
      return errorJson(403, 'FORBIDDEN', 'No tienes permisos para esta acción')
    const i = notes.findIndex((n) => n.id === params.noteId && n.leadId === params.id)
    const note = notes[i]
    if (!note || (user?.role !== 'admin' && note.authorId !== currentMemberId())) {
      return notFound('Nota')
    }
    notes.splice(i, 1)
    return okJson({ id: note.id, deleted: true })
  }),
]
