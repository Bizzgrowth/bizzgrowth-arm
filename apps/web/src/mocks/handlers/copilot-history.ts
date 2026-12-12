import type { CopilotHistoryPage } from '@inmobiliaria/contracts'
import { type HttpHandler, http } from 'msw'
import { CHATS, THREADS } from './copilot-history-data'
import { apiError, json, requireAdmin, v1 } from './shared-b'

/*
 * simulacro del historial del copiloto (Bandeja › Copiloto, solo administradores). Los
 * datos (chat directo con foto, nota de voz, propuestas ricas y trazas; grupo con un descarte del
 * filtro y un intento ignorado) están en `copilot-history-data.ts`.
 */

export const copilotHistoryHandlers: HttpHandler[] = [
  http.get(v1('/tenant/copilot/history'), () => {
    const denied = requireAdmin()
    if (denied) return denied
    return json({ items: [...CHATS].sort((a, b) => b.lastAt.localeCompare(a.lastAt)) })
  }),
  http.get(v1('/tenant/copilot/history/thread'), ({ request }) => {
    const denied = requireAdmin()
    if (denied) return denied
    const chat = new URL(request.url).searchParams.get('chat') ?? ''
    const info = CHATS.find((c) => c.chat === chat)
    if (!info) return apiError(404, 'NOT_FOUND', 'Recurso no encontrado')
    const page: CopilotHistoryPage = { chat: info, items: THREADS[chat] ?? [], nextBefore: null }
    return json(page)
  }),
  http.get(v1('/tenant/copilot/history/lead/:id'), () => {
    const denied = requireAdmin()
    if (denied) return denied
    return json({ match: null })
  }),
]
