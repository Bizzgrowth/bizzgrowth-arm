import {
  type AvailabilitySlotRow,
  availabilityReplaceSchema,
  DAY_LABELS,
  type OwnerDetail,
  type OwnerListItem,
  ownerCreateSchema,
  ownerUpdateSchema,
} from '@inmobiliaria/contracts'
import { delay, type HttpHandler, http } from 'msw'
import { API_BASE } from '@/lib/env'
import {
  compare,
  errorJson,
  mockId,
  normalize,
  notFound,
  nowIso,
  type OwnerRow,
  okJson,
  owners,
  paginate,
  properties,
  TENANT_ID,
} from './crm-seed'

const v1 = (path: string) => `${API_BASE}/v1${path}`

const ownerProperties = (id: string) => properties.filter((p) => p.ownerId === id)

const toListItem = ({ availability: _a, ...o }: OwnerRow): OwnerListItem => ({
  ...o,
  propertyCount: ownerProperties(o.id).length,
})

const toDetail = ({ availability, ...o }: OwnerRow): OwnerDetail => ({
  ...o,
  availability: [...availability].sort(
    (a, b) => a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime),
  ),
  properties: ownerProperties(o.id).map((p) => ({
    id: p.id,
    propertyCode: p.propertyCode,
    title: p.title,
    status: p.status,
    operationType: p.operationType,
    price: p.operationType === 'rent' ? (p.rentPrice ?? p.price) : p.price,
  })),
})

const phoneTaken = (phone: string, exceptId?: string) =>
  owners.some((o) => o.phone === phone && o.id !== exceptId)

const conflictPhone = () =>
  errorJson(409, 'CONFLICT', 'Ya existe un propietario con ese teléfono', {
    field: 'phone',
  })

export const ownerHandlers: HttpHandler[] = [
  http.get(v1('/owners'), async ({ request }) => {
    await delay(320)
    const url = new URL(request.url)
    const q = url.searchParams
    const search = q.get('search')
    const approval = q.get('requiresVisitApproval')
    const sort = q.get('sort') === 'createdAt' ? 'createdAt' : 'name'
    const dir = (q.get('order') ?? (sort === 'name' ? 'asc' : 'desc')) === 'asc' ? 1 : -1
    const rows = owners
      .filter((o) => {
        if (approval === 'true' || approval === '1') {
          if (!o.requiresVisitApproval) return false
        } else if ((approval === 'false' || approval === '0') && o.requiresVisitApproval) {
          return false
        }
        if (!search) return true
        const hay = normalize([o.name, o.phone, o.email ?? ''].join(' '))
        const needle = normalize(search)
        return (
          hay.includes(needle) ||
          o.phone.replace(/\D/g, '').includes(needle.replace(/\D/g, '') || '¬')
        )
      })
      .sort((a, b) => compare(a[sort], b[sort]) * dir || compare(a.id, b.id))
    return okJson(paginate(rows, url, toListItem))
  }),

  http.get(v1('/owners/:id'), async ({ params }) => {
    await delay(260)
    const o = owners.find((x) => x.id === params.id)
    return o ? okJson(toDetail(o)) : notFound('Propietario')
  }),

  http.post(v1('/owners'), async ({ request }) => {
    await delay(600)
    const parsed = ownerCreateSchema.safeParse(await request.json())
    if (!parsed.success) {
      return errorJson(400, 'VALIDATION_ERROR', 'Datos inválidos', parsed.error.issues)
    }
    const input = parsed.data
    if (phoneTaken(input.phone)) return conflictPhone()
    const row: OwnerRow = {
      id: mockId(),
      tenantId: TENANT_ID,
      name: input.name,
      phone: input.phone,
      email: input.email ?? null,
      contactPhones: input.contactPhones,
      contactPreference: input.contactPreference,
      availabilityNotes: input.availabilityNotes ?? null,
      requiresVisitApproval: input.requiresVisitApproval,
      createdAt: nowIso(),
      updatedAt: nowIso(),
      availability: [],
    }
    owners.unshift(row)
    return okJson(toDetail(row), 201)
  }),

  http.patch(v1('/owners/:id'), async ({ params, request }) => {
    await delay(450)
    const o = owners.find((x) => x.id === params.id)
    if (!o) return notFound('Propietario')
    const parsed = ownerUpdateSchema.safeParse(await request.json())
    if (!parsed.success) {
      return errorJson(400, 'VALIDATION_ERROR', 'Datos inválidos', parsed.error.issues)
    }
    const input = parsed.data
    if (input.phone && phoneTaken(input.phone, o.id)) return conflictPhone()
    Object.assign(o, input, { updatedAt: nowIso() })
    if ('email' in input) o.email = input.email ?? null
    if ('availabilityNotes' in input) o.availabilityNotes = input.availabilityNotes ?? null
    return okJson(toDetail(o))
  }),

  http.delete(v1('/owners/:id'), async ({ params }) => {
    await delay(450)
    const i = owners.findIndex((x) => x.id === params.id)
    if (i < 0) return notFound('Propietario')
    const [removed] = owners.splice(i, 1)
    for (const p of properties) if (p.ownerId === removed?.id) p.ownerId = null
    return okJson({ id: String(params.id), deleted: true as const })
  }),

  http.get(v1('/owners/:id/availability'), async ({ params }) => {
    await delay(200)
    const o = owners.find((x) => x.id === params.id)
    return o ? okJson({ slots: toDetail(o).availability }) : notFound('Propietario')
  }),

  http.put(v1('/owners/:id/availability'), async ({ params, request }) => {
    await delay(550)
    const o = owners.find((x) => x.id === params.id)
    if (!o) return notFound('Propietario')
    const parsed = availabilityReplaceSchema.safeParse(await request.json())
    if (!parsed.success) {
      return errorJson(400, 'VALIDATION_ERROR', 'Horarios inválidos', parsed.error.issues)
    }
    const { slots, requiresVisitApproval } = parsed.data
    o.availability = slots.map<AvailabilitySlotRow>((s) => ({ ...s, id: mockId(), isActive: true }))
    o.requiresVisitApproval = requiresVisitApproval ?? slots.length > 0
    o.updatedAt = nowIso()
    return okJson({
      slots: toDetail(o).availability,
      requiresVisitApproval: o.requiresVisitApproval,
    })
  }),

  // Resumen de disponibilidad del propietario de una propiedad (para agendar citas).
  http.get(v1('/properties/:id/owner-availability'), async ({ params }) => {
    await delay(220)
    const p = properties.find((x) => x.id === params.id)
    if (!p) return notFound('Propiedad')
    const o = owners.find((x) => x.id === p.ownerId)
    if (!o) return okJson({ requiresApproval: false, ownerName: null, slots: [] })
    return okJson({
      requiresApproval: o.requiresVisitApproval,
      ownerName: o.name,
      slots: toDetail(o)
        .availability.filter((s) => s.isActive)
        .map((s) => ({
          day: DAY_LABELS[s.dayOfWeek] ?? '',
          dayOfWeek: s.dayOfWeek,
          start: s.startTime,
          end: s.endTime,
        })),
    })
  }),
]
