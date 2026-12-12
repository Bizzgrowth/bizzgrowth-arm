import {
  type AssistantMenusConfig,
  assistantMenusConfigSchema,
  defaultAssistantMenusConfig,
  type Message,
} from '@inmobiliaria/contracts'
import { delay, type HttpHandler, http } from 'msw'
import { conversations, leads, messages } from './crm-seed'
import { mockId } from './crm-seed/core'
import { apiError, json, requireAdmin, v1 } from './shared-b'

/*
 * Simulacro de «Mensajes con opciones» (`/v1/assistant/menus`) y, en la conversación del
 * primer lead, un menú del Empleado IA (botones por la API oficial), la elección del cliente, un
 * menú numerado por QR y una elección por número, para ver las burbujas en la Bandeja.
 */

let config: AssistantMenusConfig = defaultAssistantMenusConfig()
let updatedAt: string | null = null

function seed() {
  const lead = leads[0]
  const conv = conversations.find((c) => c.leadId === lead?.id)
  if (!conv) return
  const t0 = Date.now() - 6 * 60_000
  let k = 0
  const push = (m: Partial<Message> & { role: Message['role']; content: string }) => {
    messages.push({
      id: mockId(),
      conversationId: conv.id,
      whatsappMessageId: `wamid.menu${k}`,
      tokensUsed: 0,
      createdAt: new Date(t0 + k++ * 60_000).toISOString(),
      reactions: [],
      kind: 'text',
      ...m,
    })
  }
  push({
    role: 'assistant',
    content:
      'Te cuento del *Apartamento 302* en el Edificio Mirador del Parque: 3 habitaciones, 2 baños y 78 m².\n\n¿Qué te gustaría hacer?',
    deliveryStatus: 'read',
    menu: {
      kind: 'buttons',
      source: 'after_property',
      options: [
        { id: 'menu:schedule_visit', title: 'Agendar visita' },
        { id: 'menu:more_photos', title: 'Ver más fotos' },
        { id: 'menu:talk_to_advisor', title: 'Hablar con un asesor' },
      ],
    },
  })
  push({
    role: 'user',
    content: 'Ver más fotos',
    choice: { optionId: 'menu:more_photos', title: 'Ver más fotos', via: 'button' },
  })
  push({
    role: 'assistant',
    // Como lo guarda la API: el cuerpo; las opciones van en `menu` (la Bandeja las pinta).
    content: 'Tengo estos cupos libres para visitarlo. ¿Qué horario te sirve?',
    deliveryStatus: 'delivered',
    menu: {
      kind: 'numbered',
      source: 'offer_slots',
      options: [
        { id: 'menu:slot:2026-12-13T10:00:00-05:00', title: 'Sáb 13 dic · 10:00 a. m.' },
        { id: 'menu:slot:2026-12-13T11:30:00-05:00', title: 'Sáb 13 dic · 11:30 a. m.' },
        { id: 'menu:slot:2026-12-15T15:00:00-05:00', title: 'Lun 15 dic · 3:00 p. m.' },
      ],
    },
  })
  push({
    role: 'user',
    content: 'Sáb 13 dic · 11:30 a. m.',
    choice: {
      optionId: 'menu:slot:2026-12-13T11:30:00-05:00',
      title: 'Sáb 13 dic · 11:30 a. m.',
      via: 'number',
      raw: 'la 2',
    },
  })
}
seed()

export const menusHandlers: HttpHandler[] = [
  http.get(v1('/assistant/menus'), async () => {
    await delay(200)
    const denied = requireAdmin()
    if (denied) return denied
    return json({ config, updatedAt })
  }),
  http.put(v1('/assistant/menus'), async ({ request }) => {
    await delay(350)
    const denied = requireAdmin()
    if (denied) return denied
    const parsed = assistantMenusConfigSchema.safeParse(await request.json())
    if (!parsed.success) {
      return apiError(400, 'VALIDATION_ERROR', 'Datos inválidos', parsed.error.issues)
    }
    config = parsed.data
    updatedAt = new Date().toISOString()
    return json({ config, updatedAt })
  }),
]
