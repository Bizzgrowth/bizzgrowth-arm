import type { ReplySuggestion } from '@inmobiliaria/contracts'
import { delay, type HttpHandler, http } from 'msw'
import { conversations, errorJson, leads, messages, notFound, okJson } from './crm-seed'
import { requireWriter, v1 } from './shared-b'

/*
 * Mock de la respuesta sugerida por la IA (Bandeja): un borrador con el nombre del cliente
 * y algo que el asesor debe confirmar; «Otra» (fresh) cambia el texto. Para revisar la tarjeta en el
 * navegador con VITE_USE_MOCKS=true.
 */

let used = 11
const VARIANTS = [
  (name: string) =>
    `Hola ${name}, el apartamento 204 de Reserva del Molino está en *$380.000.000*: 3 habitaciones, 2 baños y parqueadero.\n\nLa administración te la confirmo en un momento.\n\n¿Te gustaría conocerlo este sábado?`,
  (name: string) =>
    `${name}, claro que sí: el 204 sigue disponible y tiene *73 m²* con balcón.\n\n¿Qué día te queda bien para visitarlo?`,
]

export const inboxSuggestHandlers: HttpHandler[] = [
  http.post(v1('/conversations/:id/suggest-reply'), async ({ params, request }) => {
    await delay(1200)
    const denied = requireWriter()
    if (denied) return denied
    const id = String(params.id)
    const conv = conversations.find((c) => c.id === id)
    if (!conv) return notFound('Conversación')
    const body = (await request.json().catch(() => ({}))) as { fresh?: boolean }
    const last = messages
      .filter((m) => m.conversationId === id && m.role === 'user')
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .at(-1)
    if (!last) {
      return errorJson(
        409,
        'INVALID_STATE',
        'El cliente aún no ha escrito: no hay nada que responder.',
      )
    }
    const name = leads.find((l) => l.id === conv.leadId)?.name?.split(' ')[0] ?? 'hola'
    used += 1
    const variant = VARIANTS[body.fresh ? 1 : 0] ?? VARIANTS[0]
    const data: ReplySuggestion = {
      text: variant ? variant(name) : '',
      gaps: body.fresh ? [] : ['administración del 204'],
      forMessageId: last.id,
      cached: false,
      usage: { used, limit: 200 },
    }
    return okJson(data)
  }),
]
