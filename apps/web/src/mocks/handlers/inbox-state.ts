import type { InboxLabel, QuickReply } from '@inmobiliaria/contracts'
import { iso } from './crm-seed'
import { DAY } from './crm-seed/core'

/*
 * Estado del mock de las herramientas de la bandeja, compartido entre `inbox.ts` (la fila
 * de cada chat) y `inbox-tools.ts` (rutas nuevas): fijados, archivados, no leídos, bloqueados,
 * etiquetas, respuestas rápidas, límites y chats eliminados. Todo en memoria (se reinicia al
 * recargar), como el resto de los mocks.
 */

export const pinned = new Map<string, string>()
export const archived = new Map<string, string>()
export const markedUnread = new Set<string>()
export const blocked = new Map<string, { at: string; reason: string | null }>()
export const deleted = new Map<string, { at: string; by: string }>()
export const startedByAdvisor = new Set<string>()
/** Leads del mock que aún son CONTACTOS (el equipo escribió primero y no han respondido). */
export const contactLeads = new Set<string>()

export const labels: InboxLabel[] = [
  { id: '00000000-0000-4000-8000-00000000b001', name: 'Cliente VIP', color: 'amber', count: 0 },
  { id: '00000000-0000-4000-8000-00000000b002', name: 'Seguimiento', color: 'blue', count: 0 },
  { id: '00000000-0000-4000-8000-00000000b003', name: 'Arriendo', color: 'green', count: 0 },
  {
    id: '00000000-0000-4000-8000-00000000b004',
    name: 'Compra de contado',
    color: 'violet',
    count: 0,
  },
  {
    id: '00000000-0000-4000-8000-00000000b005',
    name: 'Documentos pendientes',
    color: 'red',
    count: 0,
  },
]
/** conversationId → ids de etiquetas. */
export const chatLabels = new Map<string, string[]>()

export const quickReplies: QuickReply[] = [
  {
    id: '00000000-0000-4000-8000-00000000c001',
    shortcut: 'saludo',
    title: 'Saludo',
    body: 'Hola {cliente}, soy {asesor} de {inmobiliaria}. ¿En qué te puedo ayudar?',
    updatedAt: iso(-3 * DAY),
  },
  {
    id: '00000000-0000-4000-8000-00000000c002',
    shortcut: 'visita',
    title: 'Agendar visita',
    body: '¿Qué día y hora te queda bien para conocer el inmueble, {cliente}?',
    updatedAt: iso(-2 * DAY),
  },
  {
    id: '00000000-0000-4000-8000-00000000c003',
    shortcut: 'documentos',
    title: 'Documentos para arrendar',
    body: 'Para el estudio necesitamos: cédula, certificado laboral y los 3 últimos extractos.',
    updatedAt: iso(-DAY),
  },
]

export const settings = {
  proactiveMaxPer24h: 2,
  newChatsPerDay: 20,
  unansweredMax: 2,
  updatedAt: null as string | null,
}

export const labelsOf = (convId: string) =>
  (chatLabels.get(convId) ?? [])
    .map((id) => labels.find((l) => l.id === id))
    .filter((l): l is InboxLabel => !!l)
    .map(({ id, name, color }) => ({ id, name, color }))
