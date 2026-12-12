import { type AppointmentUnseenItem, appointmentSeenInputSchema } from '@inmobiliaria/contracts'
import { type HttpHandler, http } from 'msw'
import { API_BASE } from '@/lib/env'
import { appointments, okJson, team } from './crm-seed'

const v1 = (path: string) => `${API_BASE}/v1${path}`

/*
 * citas nuevas de la sesión. Arranca con dos (una del Empleado IA y otra que
 * reprogramó Andrés) para que el contador de «Citas» se vea; abrir Citas las marca vistas.
 * `pushUnseenAppointment` deja a las pruebas simular una que llega en vivo.
 */

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString()

function initial(): AppointmentUnseenItem[] {
  const [, , byAssistant, byTeam] = appointments
  const andres = team[3]
  const items: AppointmentUnseenItem[] = []
  if (byAssistant) {
    items.push({
      id: byAssistant.id,
      kind: 'created',
      source: 'assistant',
      actor: null,
      at: minutesAgo(4),
    })
  }
  if (byTeam) {
    items.push({
      id: byTeam.id,
      kind: 'rescheduled',
      source: 'staff',
      actor: andres ? { id: andres.id, fullName: andres.fullName } : null,
      at: minutesAgo(25),
    })
  }
  return items
}

let unseen: AppointmentUnseenItem[] = initial()
let seenAt = 0

export function pushUnseenAppointment(item: AppointmentUnseenItem) {
  unseen = [item, ...unseen.filter((i) => i.id !== item.id)]
}

export function resetUnseenAppointments(items: AppointmentUnseenItem[] = initial()) {
  unseen = items
  seenAt = 0
}

const pending = () => unseen.filter((i) => Date.parse(i.at) > seenAt)

/** Van ANTES de `/appointments/:id` (si no, «unseen» se leería como un id). */
export const appointmentUnseenHandlers: HttpHandler[] = [
  http.get(v1('/appointments/unseen'), () => {
    const items = pending()
    return okJson({ count: items.length, latestAt: items[0]?.at ?? null, items })
  }),
  http.post(v1('/appointments/seen'), async ({ request }) => {
    const { upTo } = appointmentSeenInputSchema.parse(await request.json())
    seenAt = Math.max(seenAt, Math.min(Date.parse(upTo), Date.now()))
    return okJson({ seenAt: new Date(seenAt).toISOString() })
  }),
]
