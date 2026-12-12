import {
  bogotaDate,
  colombianBusinessDaysBetween,
  type DataRequest,
  dataRequestCloseSchema,
  dataRequestCreateSchema,
  dataRequestDueOn,
  dataRequestExtendSchema,
  LEAD_EXPORT_FORMAT,
  type LeadDataRequestBadge,
  type LeadExport,
  leadSuppressInputSchema,
} from '@inmobiliaria/contracts'
import { delay, type HttpHandler, http } from 'msw'
import { API_BASE } from '@/lib/env'
import { errorJson, leads, notFound, nowIso, okJson, paginate, TENANT_ID } from './crm-seed'
import { mockSessionUser, requireAdmin, requireWriter } from './shared-b'

/*
 * solicitudes de titulares, exportación y supresión en memoria. Una consulta
 * en trámite de ejemplo en el cuarto lead (como la siembra de la API).
 */

const v1 = (path: string) => `${API_BASE}/v1${path}`
const DAY = 86_400_000

function request(leadId: string, partial: Partial<DataRequest> = {}): DataRequest {
  const receivedOn = partial.receivedOn ?? bogotaDate(new Date(Date.now() - 3 * DAY))
  const kind = partial.kind ?? 'query'
  return {
    id: crypto.randomUUID(),
    leadId,
    kind,
    topic: 'access',
    channel: 'email',
    origin: 'panel',
    status: 'open',
    receivedOn,
    dueOn: dataRequestDueOn(kind, receivedOn),
    extendedAt: null,
    extensionReason: null,
    notes: 'Pidió por correo saber qué datos suyos tiene la inmobiliaria.',
    resolution: null,
    escalationId: null,
    createdBy: null,
    closedBy: null,
    closedAt: null,
    businessDaysLeft: null,
    createdAt: nowIso(),
    updatedAt: nowIso(),
    ...partial,
  }
}

const requests: DataRequest[] = []
const sample = leads[3]
if (sample) requests.push(request(sample.id))

const withDays = (r: DataRequest): DataRequest => ({
  ...r,
  businessDaysLeft:
    r.status === 'open' ? colombianBusinessDaysBetween(bogotaDate(new Date()), r.dueOn) : null,
})

/** Leyenda del listado: la solicitud abierta que vence primero. */
export function openDataRequestBadge(leadId: string): LeadDataRequestBadge | null {
  const r = requests
    .filter((x) => x.leadId === leadId && x.status === 'open')
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn))[0]
  return r ? { id: r.id, kind: r.kind, topic: r.topic, dueOn: r.dueOn } : null
}

export const dataRightsHandlers: HttpHandler[] = [
  http.get(v1('/leads/:id/data-requests'), async ({ params }) => {
    await delay(150)
    if (!leads.some((l) => l.id === params.id)) return notFound('Lead')
    return okJson({ items: requests.filter((r) => r.leadId === params.id).map(withDays) })
  }),

  http.post(v1('/leads/:id/data-requests'), async ({ params, request: req }) => {
    await delay(300)
    const denied = requireWriter()
    if (denied) return denied
    if (!leads.some((l) => l.id === params.id)) return notFound('Lead')
    const parsed = dataRequestCreateSchema.safeParse(await req.json())
    if (!parsed.success)
      return errorJson(400, 'VALIDATION_ERROR', 'Datos inválidos', parsed.error.issues)
    const receivedOn = parsed.data.receivedOn ?? bogotaDate(new Date())
    const r = request(String(params.id), {
      ...parsed.data,
      receivedOn,
      notes: parsed.data.notes ?? null,
      dueOn: dataRequestDueOn(parsed.data.kind, receivedOn),
      createdBy: mockSessionUser()?.id ?? null,
    })
    requests.unshift(r)
    return okJson(withDays(r), 201)
  }),

  http.get(v1('/data-requests'), async ({ request: req }) => {
    await delay(150)
    return okJson(paginate(requests.map(withDays), new URL(req.url)))
  }),

  http.post(v1('/data-requests/:id/:action'), async ({ params, request: req }) => {
    await delay(300)
    const denied = requireWriter()
    if (denied) return denied
    const r = requests.find((x) => x.id === params.id)
    if (!r) return notFound('Solicitud')
    if (r.status !== 'open') return errorJson(409, 'CONFLICT', 'La solicitud ya está cerrada')
    const body = await req.json()
    if (params.action === 'extend') {
      const parsed = dataRequestExtendSchema.safeParse(body)
      if (!parsed.success) return errorJson(400, 'VALIDATION_ERROR', 'Escribe el motivo')
      if (r.extendedAt) return errorJson(409, 'CONFLICT', 'La solicitud ya tuvo su prórroga')
      Object.assign(r, {
        extendedAt: nowIso(),
        extensionReason: parsed.data.reason,
        dueOn: dataRequestDueOn(r.kind, r.receivedOn, true),
      })
    } else {
      const parsed = dataRequestCloseSchema.safeParse(body)
      if (!parsed.success) return errorJson(400, 'VALIDATION_ERROR', 'Escribe la respuesta')
      Object.assign(r, {
        status: 'closed',
        resolution: parsed.data.resolution,
        closedAt: nowIso(),
        closedBy: mockSessionUser()?.id ?? null,
      })
    }
    return okJson(withDays(r))
  }),

  http.get(v1('/leads/:id/export'), async ({ params }) => {
    await delay(400)
    const denied = requireAdmin()
    if (denied) return denied
    const l = leads.find((x) => x.id === params.id)
    if (!l) return notFound('Lead')
    const { hasCriticalEscalation: _h, ...lead } = l
    const data: LeadExport = {
      format: LEAD_EXPORT_FORMAT,
      generatedAt: nowIso(),
      controller: { id: TENANT_ID, name: 'Andina Propiedades (demo)' },
      lead: {
        ...lead,
        phoneHidden: false,
        nameSource: null,
        profileName: null,
        overPlan: false,
        verified: true,
        verifiedAt: l.createdAt,
        verifiedVia: 'origin',
        isContact: false,
        leadSince: l.createdAt,
      },
      assistantMemory: null,
      teamNotes: [],
      conversations: [],
      appointments: [],
      escalations: [],
      propertyViews: [],
      linkedIdentities: [],
      consents: [],
      dataRequests: requests.filter((r) => r.leadId === l.id).map(withDays),
    }
    return okJson(data)
  }),

  http.post(v1('/leads/:id/suppress'), async ({ params, request: req }) => {
    await delay(500)
    const denied = requireAdmin()
    if (denied) return denied
    const i = leads.findIndex((x) => x.id === params.id)
    if (i < 0) return notFound('Lead')
    if (!leadSuppressInputSchema.safeParse(await req.json()).success)
      return errorJson(400, 'VALIDATION_ERROR', 'Escribe SUPRIMIR para confirmar')
    leads.splice(i, 1)
    for (const r of requests.filter((x) => x.leadId === params.id)) {
      Object.assign(r, { leadId: null, notes: null, status: 'closed', closedAt: nowIso() })
    }
    return okJson({
      leadId: String(params.id),
      suppressed: true as const,
      removed: {
        conversations: 1,
        messages: 6,
        appointments: 0,
        escalations: 0,
        files: 0,
        traces: 3,
      },
      excludedIdentities: 1,
    })
  }),
]
