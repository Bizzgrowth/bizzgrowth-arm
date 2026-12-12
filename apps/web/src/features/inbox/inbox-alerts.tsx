import type { RealtimeEvent } from '@inmobiliaria/contracts'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { useSession } from '@/features/auth/session'
import { usePermissions } from '@/features/auth/use-permissions'
import { useEventBus } from '@/lib/event-bus'
import { inboxCountsQuery, inboxKeys } from './queries'
import { useMessageSound } from './use-message-sound'
import { useTabBadge } from './use-tab-badge'

/*
 * Avisos de chats en TODO el panel, montado una vez en el marco de la app:
 *  - el tono de mensaje nuevo de un cliente (en cualquier pantalla, también con el chat abierto
 *    y a la vista en la Bandeja), con la preferencia y el antispam de `useMessageSound`;
 *  - el «(N)» del título y el punto rojo del ícono con TODOS los chats sin leer
 *    (`/v1/inbox/counts`, la misma consulta que el menú lateral y la Bandeja).
 * Los conteos se refrescan con los eventos del bus: agrupados (≤ 1 vez cada 1,5 s) con la pestaña
 * a la vista y AL INSTANTE oculta (Chrome retrasa los temporizadores de las pestañas ocultas hasta
 * 1 min y el número se quedaba congelado). Al volver a la pestaña y al reconectar, también.
 * Sin `conversations:read` no hay suscripción, ni conteos, ni sonido, ni aviso.
 */

const COUNTS_MS = 1500

const EVENTS = ['message.created', 'message.updated', 'conversation.updated', 'lead.updated']

export function InboxAlerts() {
  const qc = useQueryClient()
  const { can } = usePermissions()
  const userId = useSession()?.user.id
  const allowed = can('conversations:read')
  const counts = useQuery(inboxCountsQuery({}, allowed))
  useTabBadge(allowed ? counts.data?.unread : 0)
  const sound = useMessageSound(userId)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const refreshCounts = () => void qc.invalidateQueries({ queryKey: inboxKeys.countsAll() })
  const cancelTimer = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }

  const scheduleCounts = () => {
    if (document.visibilityState === 'hidden') {
      cancelTimer()
      refreshCounts()
      return
    }
    if (timer.current) return
    timer.current = setTimeout(() => {
      timer.current = null
      refreshCounts()
    }, COUNTS_MS)
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: un solo oyente por permiso
  useEffect(() => {
    if (!allowed) return
    const onVisible = () => {
      if (document.visibilityState === 'visible') refreshCounts()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      cancelTimer()
    }
  }, [allowed])

  useEventBus<RealtimeEvent>({
    enabled: allowed,
    // Sigue escuchando con la pestaña oculta: para eso están el sonido y el aviso.
    background: true,
    events: EVENTS,
    onReconnect: refreshCounts,
    onEvent: ({ data }) => {
      if (typeof data !== 'object' || data === null || !('type' in data)) return
      if (data.type === 'message.created') {
        scheduleCounts()
        // Los grupos no suenan (como un grupo silenciado en WhatsApp).
        if (data.data.role === 'user' && !data.data.group) sound.notify()
      } else if (data.type === 'message.updated') {
        if (data.data.change !== 'media') scheduleCounts()
      } else {
        scheduleCounts()
      }
    },
  })

  return null
}
