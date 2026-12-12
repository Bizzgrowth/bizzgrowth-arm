import {
  AVATAR_MAX_BYTES,
  normalizePhone,
  profileUpdateSchema,
  type User,
  userInviteSchema,
  userUpdateSchema,
} from '@inmobiliaria/contracts'
import { delay, type HttpHandler, http } from 'msw'
import { API_BASE } from '@/lib/env'
import { MOCK_FACES } from './mock-faces'
import { readEditorFields, toDataUrl } from './settings'
import {
  apiError,
  daysAgo,
  json,
  MOCK_TENANT_ID,
  MOCK_USER_IDS,
  mockSessionUser,
  paginate,
  requireAdmin,
  requireWriter,
  uuid,
  v1,
} from './shared-b'

/** Equipo de demostración (los 3 primeros coinciden con los usuarios del mock de auth). */
export const mockUsers: User[] = [
  {
    id: MOCK_USER_IDS.admin,
    tenantId: MOCK_TENANT_ID,
    email: 'admin@demo.co',
    fullName: 'Laura Restrepo',
    avatarUrl: MOCK_FACES['admin@demo.co'] ?? null,
    avatarSourceUrl: null,
    avatarCrop: null,
    phone: '+573104567890',
    role: 'admin',
    isActive: true,
    status: 'active',
    createdAt: daysAgo(210),
    updatedAt: daysAgo(3),
  },
  {
    id: MOCK_USER_IDS.agent,
    tenantId: MOCK_TENANT_ID,
    email: 'agente@demo.co',
    fullName: 'Carlos Gómez',
    avatarUrl: MOCK_FACES['agente@demo.co'] ?? null,
    avatarSourceUrl: null,
    avatarCrop: null,
    phone: '+573157894561',
    role: 'agent',
    isActive: true,
    status: 'active',
    createdAt: daysAgo(160),
    updatedAt: daysAgo(12),
  },
  {
    id: MOCK_USER_IDS.readOnly,
    tenantId: MOCK_TENANT_ID,
    email: 'lectura@demo.co',
    fullName: 'Sofía Martínez',
    avatarUrl: null,
    avatarSourceUrl: null,
    avatarCrop: null,
    phone: null,
    role: 'read_only',
    isActive: true,
    status: 'active',
    createdAt: daysAgo(90),
    updatedAt: daysAgo(40),
  },
  {
    id: '4e9c3a6f-9d5b-4c4a-bf6e-8b0d2a5f7c04',
    tenantId: MOCK_TENANT_ID,
    email: 'valentina.ospina@demo.co',
    fullName: 'Valentina Ospina',
    avatarUrl: null,
    avatarSourceUrl: null,
    avatarCrop: null,
    phone: '+573012345678',
    role: 'agent',
    isActive: true,
    status: 'invited',
    createdAt: daysAgo(2),
    updatedAt: daysAgo(2),
  },
]

export const findMockUser = (id: string | null | undefined) =>
  mockUsers.find((u) => u.id === id) ?? null

export const userRef = (id: string | null | undefined) => {
  const u = findMockUser(id)
  return u ? { id: u.id, fullName: u.fullName, avatarUrl: u.avatarUrl, phone: u.phone } : null
}

/** Límite de demostración (el plan Esencial real permite 3; aquí más para poder probar invitar). */
const MOCK_USER_LIMIT = 6

const activeAdmins = () => mockUsers.filter((u) => u.role === 'admin' && u.isActive)

function updateUser(id: string, patch: Partial<User>): User | null {
  const i = mockUsers.findIndex((u) => u.id === id)
  const current = mockUsers[i]
  if (i < 0 || !current) return null
  const next: User = { ...current, ...patch, updatedAt: new Date().toISOString() }
  mockUsers[i] = next
  return next
}

const inviteUrl = () =>
  `${typeof location === 'undefined' ? 'http://localhost:5180' : location.origin}/reset-password?token=${uuid().replaceAll('-', '')}&invite=1`

/** Refleja nombre/rol en el mock de auth (la sesión muestra el nombre en el menú). */
function syncAuthUser(user: User) {
  try {
    const raw = localStorage.getItem('inmo-mock-db-v2')
    if (!raw) return
    const db = JSON.parse(raw) as {
      users: { id: string; name: string; role: string; image?: string | null }[]
    }
    const u = db.users.find((x) => x.id === user.id)
    if (u) {
      u.name = user.fullName
      u.role = user.role
      u.image = user.avatarUrl
      localStorage.setItem('inmo-mock-db-v2', JSON.stringify(db))
    }
  } catch {
    // sin persistencia
  }
}

export const usersHandlers: HttpHandler[] = [
  http.get(v1('/users'), async ({ request }) => {
    await delay(260)
    const url = new URL(request.url)
    const search = url.searchParams.get('search')?.toLowerCase() ?? ''
    const role = url.searchParams.get('role')
    const isActive = url.searchParams.get('isActive')
    const items = mockUsers.filter(
      (u) =>
        (!search ||
          u.fullName.toLowerCase().includes(search) ||
          u.email.toLowerCase().includes(search)) &&
        (!role || u.role === role) &&
        (isActive === null || String(u.isActive) === isActive || (isActive === '1') === u.isActive),
    )
    return json(paginate(items, url, 50))
  }),

  http.patch(v1('/users/me'), async ({ request }) => {
    await delay(450)
    const denied = requireWriter()
    if (denied) return denied
    const me = mockSessionUser()
    if (!me) return apiError(401, 'UNAUTHORIZED', 'Inicia sesión')
    const parsed = profileUpdateSchema.safeParse(await request.json())
    if (!parsed.success) {
      return apiError(400, 'VALIDATION_ERROR', 'Datos inválidos', parsed.error.issues)
    }
    const { phone, ...rest } = parsed.data
    const user = updateUser(me.id, {
      ...rest,
      ...(phone !== undefined ? { phone: phone ? (normalizePhone(phone) ?? phone) : null } : {}),
    })
    if (!user) return apiError(404, 'NOT_FOUND', 'Usuario no encontrado')
    syncAuthUser(user)
    return json(user)
  }),

  http.post(v1('/users/me/avatar'), async ({ request }) => {
    await delay(600)
    const denied = requireWriter()
    if (denied) return denied
    const me = mockSessionUser()
    if (!me) return apiError(401, 'UNAUTHORIZED', 'Inicia sesión')
    const form = await request.formData()
    const file = form.get('file')
    if (!(file instanceof File)) return apiError(400, 'VALIDATION_ERROR', 'Falta el archivo')
    if (file.size > AVATAR_MAX_BYTES) {
      return apiError(413, 'PAYLOAD_TOO_LARGE', 'La imagen supera 2 MB')
    }
    const edited = readEditorFields(form)
    if (!edited) return apiError(400, 'VALIDATION_ERROR', 'Encuadre no válido')
    const current = findMockUser(me.id)
    const avatarUrl = await toDataUrl(file)
    const user = updateUser(me.id, {
      avatarUrl,
      avatarSourceUrl: edited.source
        ? await toDataUrl(edited.source)
        : edited.crop
          ? (current?.avatarSourceUrl ?? null)
          : avatarUrl,
      avatarCrop: edited.crop,
    })
    if (!user) return apiError(404, 'NOT_FOUND', 'Usuario no encontrado')
    syncAuthUser(user)
    return json(user)
  }),

  http.delete(v1('/users/me/avatar'), async () => {
    await delay(400)
    const denied = requireWriter()
    if (denied) return denied
    const me = mockSessionUser()
    if (!me) return apiError(401, 'UNAUTHORIZED', 'Inicia sesión')
    const user = updateUser(me.id, { avatarUrl: null, avatarSourceUrl: null, avatarCrop: null })
    if (!user) return apiError(404, 'NOT_FOUND', 'Usuario no encontrado')
    syncAuthUser(user)
    return json(user)
  }),

  http.get(v1('/users/:id'), async ({ params }) => {
    await delay(180)
    const u = findMockUser(String(params.id))
    return u ? json(u) : apiError(404, 'NOT_FOUND', 'Usuario no encontrado')
  }),

  http.post(v1('/users/invite'), async ({ request }) => {
    await delay(700)
    const denied = requireAdmin()
    if (denied) return denied
    const parsed = userInviteSchema.safeParse(await request.json())
    if (!parsed.success) {
      return apiError(400, 'VALIDATION_ERROR', 'Datos inválidos', parsed.error.issues)
    }
    const input = parsed.data
    if (mockUsers.some((u) => u.email === input.email)) {
      return apiError(409, 'USER_ALREADY_EXISTS', 'Ya existe un usuario con ese correo')
    }
    const current = mockUsers.filter((u) => u.status !== 'inactive').length
    if (current >= MOCK_USER_LIMIT) {
      return apiError(
        402,
        'PLAN_LIMIT',
        `Límite de usuarios alcanzado (${current}/${MOCK_USER_LIMIT}). Actualiza tu plan para crear más.`,
        { resource: 'users', current, limit: MOCK_USER_LIMIT },
      )
    }
    const now = new Date().toISOString()
    const user: User = {
      id: uuid(),
      tenantId: MOCK_TENANT_ID,
      email: input.email,
      fullName: input.fullName,
      avatarUrl: null,
      avatarSourceUrl: null,
      avatarCrop: null,
      phone: input.phone ? (normalizePhone(input.phone) ?? input.phone) : null,
      role: input.role,
      isActive: true,
      status: 'invited',
      createdAt: now,
      updatedAt: now,
    }
    mockUsers.push(user)
    // Demo: el correo saliente no está configurado → se devuelve el enlace para compartir.
    return json({ user, emailSent: false, inviteUrl: inviteUrl() }, 201)
  }),

  http.post(v1('/users/:id/resend-invite'), async ({ params }) => {
    await delay(500)
    const denied = requireAdmin()
    if (denied) return denied
    const user = findMockUser(String(params.id))
    if (!user) return apiError(404, 'NOT_FOUND', 'Usuario no encontrado')
    if (user.status !== 'invited') {
      return apiError(409, 'INVALID_STATE', 'El usuario ya aceptó la invitación')
    }
    return json({ user, emailSent: false, inviteUrl: inviteUrl() })
  }),

  http.patch(v1('/users/:id'), async ({ params, request }) => {
    await delay(450)
    const denied = requireAdmin()
    if (denied) return denied
    const id = String(params.id)
    const target = findMockUser(id)
    if (!target) return apiError(404, 'NOT_FOUND', 'Usuario no encontrado')
    const parsed = userUpdateSchema.safeParse(await request.json())
    if (!parsed.success) {
      return apiError(400, 'VALIDATION_ERROR', 'Datos inválidos', parsed.error.issues)
    }
    const input = parsed.data
    if (
      input.role &&
      input.role !== 'admin' &&
      target.role === 'admin' &&
      activeAdmins().length <= 1
    ) {
      return apiError(409, 'LAST_ADMIN', 'No puedes quitar el rol al último administrador')
    }
    const { phone, ...rest } = input
    const user = updateUser(id, {
      ...rest,
      ...(phone !== undefined ? { phone: phone ? (normalizePhone(phone) ?? phone) : null } : {}),
    })
    if (user) syncAuthUser(user)
    return user ? json(user) : apiError(404, 'NOT_FOUND', 'Usuario no encontrado')
  }),

  http.post(v1('/users/:id/deactivate'), async ({ params }) => {
    await delay(400)
    const denied = requireAdmin()
    if (denied) return denied
    const id = String(params.id)
    if (id === mockSessionUser()?.id) {
      return apiError(400, 'CANNOT_MODIFY_SELF', 'No puedes desactivarte a ti mismo')
    }
    const target = findMockUser(id)
    if (!target) return apiError(404, 'NOT_FOUND', 'Usuario no encontrado')
    if (target.role === 'admin' && activeAdmins().length <= 1) {
      return apiError(409, 'LAST_ADMIN', 'No puedes desactivar al último administrador')
    }
    const user = updateUser(id, { isActive: false, status: 'inactive' })
    return json(user)
  }),

  http.post(v1('/users/:id/activate'), async ({ params }) => {
    await delay(400)
    const denied = requireAdmin()
    if (denied) return denied
    const id = String(params.id)
    const target = findMockUser(id)
    if (!target) return apiError(404, 'NOT_FOUND', 'Usuario no encontrado')
    const user = updateUser(id, { isActive: true, status: 'active' })
    return json(user)
  }),

  http.delete(v1('/users/:id'), async ({ params }) => {
    await delay(450)
    const denied = requireAdmin()
    if (denied) return denied
    const id = String(params.id)
    if (id === mockSessionUser()?.id) {
      return apiError(400, 'CANNOT_MODIFY_SELF', 'No puedes eliminarte a ti mismo')
    }
    const i = mockUsers.findIndex((u) => u.id === id)
    const target = mockUsers[i]
    if (i < 0 || !target) return apiError(404, 'NOT_FOUND', 'Usuario no encontrado')
    if (target.role === 'admin' && activeAdmins().length <= 1) {
      return apiError(409, 'LAST_ADMIN', 'No puedes eliminar al último administrador')
    }
    mockUsers.splice(i, 1)
    return json({ id, deleted: true as const })
  }),

  // Better Auth: cambio de contraseña (respuesta sin el sobre `{ success, data }`).
  http.post(`${API_BASE}/auth/change-password`, async ({ request }) => {
    await delay(600)
    const body = (await request.json()) as { currentPassword?: string; newPassword?: string }
    try {
      const raw = localStorage.getItem('inmo-mock-db-v2')
      const db = raw
        ? (JSON.parse(raw) as {
            sessionUserId: string | null
            users: { id: string; password: string }[]
          })
        : null
      const user = db?.users.find((u) => u.id === db.sessionUserId)
      if (!db || !user) {
        return Response.json({ code: 'UNAUTHORIZED', message: 'Unauthorized' }, { status: 401 })
      }
      if (user.password !== body.currentPassword) {
        return Response.json(
          { code: 'INVALID_PASSWORD', message: 'Invalid password' },
          { status: 400 },
        )
      }
      user.password = body.newPassword ?? user.password
      localStorage.setItem('inmo-mock-db-v2', JSON.stringify(db))
      return Response.json({ token: null, user: { id: user.id } })
    } catch {
      return Response.json({ code: 'INTERNAL', message: 'Error' }, { status: 500 })
    }
  }),
]
