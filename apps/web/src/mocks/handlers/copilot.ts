import {
  type CopilotConfig,
  type CopilotMember,
  copilotConfirmConfigSchema,
  copilotMemberInputSchema,
  copilotMemberUpdateSchema,
  copilotSwitchInputSchema,
  defaultCopilotConfirmConfig,
} from '@inmobiliaria/contracts'
import { type HttpHandler, http } from 'msw'
import { copilotImagesHandlers } from './copilot-images'
import { copilotVoiceHandlers } from './copilot-voice'
import { apiError, json, requireAdmin, uuid, v1 } from './shared-b'

/* Simulacro de las personas autorizadas del copiloto del equipo (panel en modo demo). */

const now = () => new Date().toISOString()
const member = (o: Partial<CopilotMember> & Pick<CopilotMember, 'name'>): CopilotMember => ({
  id: uuid(),
  phone: null,
  lid: null,
  status: 'authorized',
  canQuery: true,
  canEdit: false,
  // Permisos de imágenes, apagados por defecto.
  canImages: false,
  canAnalyze: false,
  userId: null,
  lastSeenAt: null,
  createdAt: now(),
  updatedAt: now(),
  ...o,
})

const TEAM = [
  { userId: '7d0f2c1a-0000-4000-8000-000000000001', name: 'Laura Gómez', role: 'admin' },
  { userId: '7d0f2c1a-0000-4000-8000-000000000002', name: 'Andrés Pérez', role: 'agent' },
  { userId: '7d0f2c1a-0000-4000-8000-000000000003', name: 'Laura Asesora', role: 'agent' },
]

let enabled = true
// «Confirmar con emojis» (null = nunca guardado: valores por defecto).
let confirm = { config: defaultCopilotConfirmConfig(), updatedAt: null as string | null }

let members: CopilotMember[] = [
  member({
    name: 'Laura Gómez',
    phone: '+573001110001',
    canEdit: true,
    canImages: true,
    canAnalyze: true,
    lastSeenAt: now(),
    userId: TEAM[0]?.userId ?? null,
  }),
  // Puede crear imágenes pero no guardarlas (solo consultar): ve el aviso.
  member({ name: 'Andrés Pérez', phone: '+573001110002', lid: '4455667788990', canImages: true }),
  member({ name: 'Practicante', phone: '+573001110003', status: 'excluded' }),
  // Autorizada pero sin conectar (WhatsApp con el número oculto): «Conectar WhatsApp».
  member({ name: 'Carolina Pérez', phone: '+573001110004', canEdit: true }),
]

export const copilotConfigMock = (): CopilotConfig => ({
  members,
  unknownSenders: [
    {
      name: 'Cliente curioso',
      phone: '+573109990001',
      lid: null,
      lastAt: new Date(Date.now() - 3 * 3_600_000).toISOString(),
      attempts: 2,
    },
  ],
  teamCandidates: [
    { userId: TEAM[2]?.userId ?? uuid(), name: 'Laura Asesora', phone: '+573005550101' },
  ],
  team: TEAM,
  hasTargets: true,
  lineIssues: [],
})

export const copilotHandlers: HttpHandler[] = [
  ...copilotImagesHandlers,
  http.get(v1('/tenant/copilot'), () => requireAdmin() ?? json(copilotConfigMock())),
  http.post(v1('/tenant/copilot/members'), async ({ request }) => {
    const parsed = copilotMemberInputSchema.safeParse(await request.json())
    if (!parsed.success) return apiError(400, 'VALIDATION_ERROR', 'Datos inválidos')
    if (members.some((m) => parsed.data.phone && m.phone === parsed.data.phone)) {
      return apiError(409, 'CONFLICT', 'Ese celular o identificador ya está en la lista')
    }
    // Como la API, el LID de un «intento» no se copia (se conecta con el código).
    const created = member({
      ...parsed.data,
      lid: null,
      canQuery: true,
      userId: parsed.data.userId ?? null,
    })
    members = [...members, created]
    return json(created, 201)
  }),
  http.patch(v1('/tenant/copilot/members/:id'), async ({ params, request }) => {
    const parsed = copilotMemberUpdateSchema.safeParse(await request.json())
    const found = members.find((m) => m.id === params.id)
    if (!found) return apiError(404, 'NOT_FOUND', 'Persona no encontrada')
    if (!parsed.success) return apiError(400, 'VALIDATION_ERROR', 'Datos inválidos')
    const next = { ...found, ...parsed.data, updatedAt: now() } as CopilotMember
    members = members.map((m) => (m.id === found.id ? next : m))
    return json(next)
  }),
  http.get(v1('/tenant/copilot/confirm'), () => requireAdmin() ?? json(confirm)),
  http.put(v1('/tenant/copilot/confirm'), async ({ request }) => {
    const parsed = copilotConfirmConfigSchema.safeParse(await request.json())
    if (!parsed.success) {
      return apiError(400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Datos inválidos')
    }
    confirm = { config: parsed.data, updatedAt: now() }
    return json(confirm)
  }),
  // Interruptor general, código de vinculación y «Desconectar WhatsApp».
  http.get(v1('/tenant/copilot/settings'), () => requireAdmin() ?? json({ enabled })),
  http.put(v1('/tenant/copilot/settings'), async ({ request }) => {
    const parsed = copilotSwitchInputSchema.safeParse(await request.json())
    if (!parsed.success) return apiError(400, 'VALIDATION_ERROR', 'Datos inválidos')
    enabled = parsed.data.enabled
    return json({ enabled })
  }),
  http.post(v1('/tenant/copilot/members/:id/pairing-code'), ({ params }) => {
    const found = members.find((m) => m.id === params.id)
    if (!found) return apiError(404, 'NOT_FOUND', 'Persona no encontrada')
    const code = String(Math.floor(100000 + Math.random() * 900000))
    return json(
      {
        memberId: found.id,
        memberName: found.name,
        code,
        expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
        linePhone: '+573000000101',
        message: `COPILOTO ${code}`,
      },
      201,
    )
  }),
  http.post(v1('/tenant/copilot/members/:id/disconnect'), ({ params }) => {
    const found = members.find((m) => m.id === params.id)
    if (!found) return apiError(404, 'NOT_FOUND', 'Persona no encontrada')
    const next = { ...found, lid: null, lastSeenAt: null, updatedAt: now() }
    members = members.map((m) => (m.id === found.id ? next : m))
    return json(next)
  }),
  http.delete(v1('/tenant/copilot/members/:id'), ({ params }) => {
    if (!members.some((m) => m.id === params.id)) {
      return apiError(404, 'NOT_FOUND', 'Persona no encontrada')
    }
    members = members.filter((m) => m.id !== params.id)
    return json({ id: String(params.id), deleted: true })
  }),
  // «Llamadas de voz».
  ...copilotVoiceHandlers,
]
