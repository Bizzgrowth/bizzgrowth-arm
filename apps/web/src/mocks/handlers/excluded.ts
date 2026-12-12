import { type ExcludedContact, excludedContactCreateSchema } from '@inmobiliaria/contracts'
import { delay, type HttpHandler, http } from 'msw'
import {
  apiError,
  daysAgo,
  json,
  MOCK_USER_IDS,
  mockSessionUser,
  paginate,
  requireWriter,
  uuid,
  v1,
} from './shared-b'

const contacts: ExcludedContact[] = [
  {
    id: 'd4e5f6a7-1b2c-4d3e-9f4a-5b6c7d8e9f01',
    phone: '+573128765432',
    source: 'manual',
    name: 'Don Jairo (aseo edificio)',
    reason: 'Proveedor de aseo, no es cliente',
    createdBy: MOCK_USER_IDS.admin,
    createdAt: daysAgo(30),
  },
  {
    id: 'd4e5f6a7-2b3c-4d4e-9f5a-6b7c8d9e0f02',
    phone: '+573206543210',
    source: 'manual',
    name: 'Mamá de Laura',
    reason: 'Familiar',
    createdBy: MOCK_USER_IDS.admin,
    createdAt: daysAgo(21),
  },
  {
    id: 'd4e5f6a7-3c4d-4e5f-af6b-7c8d9e0f1a03',
    phone: '+573011112233',
    source: 'manual',
    name: null,
    reason: 'Spam de publicidad',
    createdBy: MOCK_USER_IDS.agent,
    createdAt: daysAgo(4),
  },
  {
    id: 'd4e5f6a7-4d5e-4f6a-8b7c-8d9e0f1a2b04',
    phone: null,
    source: 'suppression',
    name: null,
    reason: 'Datos suprimidos (Ley 1581)',
    createdBy: MOCK_USER_IDS.admin,
    createdAt: daysAgo(2),
  },
]

export const excludedHandlers: HttpHandler[] = [
  http.get(v1('/excluded-contacts'), async ({ request }) => {
    await delay(220)
    const url = new URL(request.url)
    const q = url.searchParams.get('search')?.toLowerCase().replace(/\s/g, '') ?? ''
    const items = contacts
      .filter(
        (c) =>
          !q ||
          (c.phone ?? '').includes(q) ||
          (c.name ?? '').toLowerCase().replace(/\s/g, '').includes(q) ||
          (c.reason ?? '').toLowerCase().replace(/\s/g, '').includes(q),
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    return json(paginate(items, url, 100))
  }),

  http.post(v1('/excluded-contacts'), async ({ request }) => {
    await delay(380)
    const denied = requireWriter()
    if (denied) return denied
    const parsed = excludedContactCreateSchema.safeParse(await request.json())
    if (!parsed.success)
      return apiError(400, 'VALIDATION_ERROR', 'Datos inválidos', parsed.error.issues)
    if (contacts.some((c) => c.phone === parsed.data.phone)) {
      return apiError(409, 'CONFLICT', 'Ese contacto ya está excluido')
    }
    const contact: ExcludedContact = {
      id: uuid(),
      phone: parsed.data.phone,
      source: 'manual',
      name: parsed.data.name ?? null,
      reason: parsed.data.reason ?? null,
      createdBy: mockSessionUser()?.id ?? null,
      createdAt: new Date().toISOString(),
    }
    contacts.unshift(contact)
    return json(contact, 201)
  }),

  http.delete(v1('/excluded-contacts/:id'), async ({ params }) => {
    await delay(300)
    const denied = requireWriter()
    if (denied) return denied
    const i = contacts.findIndex((c) => c.id === String(params.id))
    if (i < 0) return apiError(404, 'NOT_FOUND', 'Contacto no encontrado')
    contacts.splice(i, 1)
    return json({ id: String(params.id), deleted: true as const })
  }),
]
