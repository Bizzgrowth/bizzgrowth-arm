import type { EscalationPriority, EscalationStatus, LeadStatus } from '@inmobiliaria/contracts'
import { conversations, leads, messages, owners, properties } from '../handlers/crm-seed'
import { DAY, HOUR, iso, mockId } from '../handlers/crm-seed/core'
import { make } from '../handlers/escalations/factory'
import { store as escalations } from '../handlers/escalations/store'
import { properties as publicProperties } from '../handlers/public/catalog-data'
import { isLargeVolume, LARGE_VOLUME } from './flag'

/*
 * Volumen grande de los mocks. Se aplica UNA vez al arrancar MSW, después de evaluar todas
 * las semillas (así los ids deterministas del modo normal no cambian). Las filas nuevas son
 * copias de las semillas con id, nombre y fechas propios: lo que importa es la cantidad.
 */

const FIRST_NAMES = ['Ana', 'Luis', 'Sofía', 'Juan', 'Valentina', 'Carlos', 'Mariana', 'Andrés']
const LAST_NAMES = ['Gómez', 'Restrepo', 'Ospina', 'Zapata', 'Muñoz', 'Vélez', 'Arango', 'Ríos']
const LEAD_STATUSES: LeadStatus[] = [
  'new',
  'qualified',
  'contacted',
  'interested',
  'negotiating',
  'won',
  'lost',
]
const PRIORITIES: EscalationPriority[] = ['critical', 'high', 'normal']
const ESCALATION_STATUSES: EscalationStatus[] = ['open', 'in_progress', 'resolved', 'closed']

const pick = <T>(list: readonly T[], i: number): T => list[i % list.length] as T
const personName = (i: number) =>
  `${pick(FIRST_NAMES, i)} ${pick(LAST_NAMES, Math.floor(i / FIRST_NAMES.length))} ${i}`
const phone = (i: number) => `+5730${String(10_000_000 + i).padStart(8, '0')}`

function addLeads(): void {
  const base = [...leads]
  for (let i = 0; i < LARGE_VOLUME.leads; i++) {
    const seed = pick(base, i)
    const created = -(i * 0.3 + 1) * DAY
    leads.push({
      ...seed,
      id: mockId(),
      name: personName(i),
      phone: phone(i),
      email: null,
      status: pick(LEAD_STATUSES, i),
      score: 10 + ((i * 37) % 90),
      tags: [],
      lastContactAt: iso(-(i % 300) * HOUR - 30 * 60_000),
      createdAt: iso(created),
      updatedAt: iso(created / 2),
      hasCriticalEscalation: false,
    })
  }
}

function addProperties(): void {
  const base = [...properties]
  for (let i = 0; i < LARGE_VOLUME.properties; i++) {
    const seed = pick(base, i)
    properties.push({
      ...seed,
      id: mockId(),
      propertyCode: `PROP-${String(base.length + i + 1).padStart(5, '0')}`,
      title: `${seed.title} · ${i + 1}`,
      isFeatured: false,
      createdAt: iso(-(i * 0.2 + 1) * DAY),
      updatedAt: iso(-(i * 0.1 + 1) * DAY),
    })
  }
}

function addOwners(): void {
  const base = [...owners]
  for (let i = 0; i < LARGE_VOLUME.owners; i++) {
    owners.push({
      ...pick(base, i),
      id: mockId(),
      name: personName(i + 7),
      phone: phone(50_000 + i),
      email: null,
    })
  }
}

/** 2000 mensajes en la conversación del primer lead (la del detalle con historial largo). */
function addMessages(): void {
  const conversation = conversations[0]
  if (!conversation) return
  const existing = messages.filter((m) => m.conversationId === conversation.id).length
  const start = Date.now() - (LARGE_VOLUME.messages + 10) * 7 * 60_000
  for (let k = 0; k < LARGE_VOLUME.messages - existing; k++) {
    const user = k % 2 === 0
    messages.push({
      id: mockId(),
      conversationId: conversation.id,
      role: user ? 'user' : 'assistant',
      content: user
        ? `Mensaje ${k + 1} del cliente: ¿siguen disponibles los apartamentos de Laureles?`
        : `Respuesta ${k + 1}: sí, te comparto las opciones con fotos y el valor de la administración. ¿Qué día te queda bien para visitarlos?`,
      whatsappMessageId: null,
      tokensUsed: user ? 0 : 140,
      // Antes de los mensajes de la semilla: la conversación sigue terminando igual.
      createdAt: new Date(start + k * 7 * 60_000 - 3 * DAY).toISOString(),
    })
  }
  conversation.messageCount = LARGE_VOLUME.messages
}

function addEscalations(): void {
  for (let i = 0; i < LARGE_VOLUME.escalations; i++) {
    escalations.push(
      make({
        // Sin lead la mayoría: cada lead crea su conversación de ejemplo (coste innecesario).
        leadIdx: i % 10 === 0 ? i % 5 : null,
        propertyIdx: i % 3 === 0 ? null : i % 4,
        reason: i % 2 === 0 ? 'complex_question' : 'negotiation',
        reasonDetail: `Caso de prueba ${i + 1}: el cliente pide hablar con un asesor.`,
        priority: pick(PRIORITIES, i),
        status: pick(ESCALATION_STATUSES, i),
        minutesAgo: 60 + i * 17,
      }),
    )
  }
}

function addPortalProperties(): void {
  const base = [...publicProperties]
  for (let i = 0; i < LARGE_VOLUME.portalProperties; i++) {
    const seed = pick(base, i)
    publicProperties.push({
      ...seed,
      id: `7a3e5c1d-2b4f-4e6a-8c9d-${(0x100000 + i).toString(16).padStart(12, '0')}`,
      propertyCode: `PROP-${String(20_000 + i).padStart(5, '0')}`,
      title: `${seed.title} · ${i + 1}`,
      isFeatured: false,
      updatedAt: iso(-(i * 0.1 + 2) * DAY),
    })
  }
}

let applied = false

/** Genera el volumen grande si está activo (ver `flag.ts`). Idempotente. */
export function applyLargeVolume(): boolean {
  if (applied || !isLargeVolume()) return applied
  applied = true
  addOwners()
  addProperties()
  addLeads()
  addMessages()
  addEscalations()
  addPortalProperties()
  return true
}
