import { type InboxItem, inboxItemSchema, type RealtimeEvent } from '@inmobiliaria/contracts'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { refreshNewestMessages } from '@/features/leads/messages-cache'
import { api } from '@/lib/api-client'
import { useEventBus } from '@/lib/event-bus'
import { forgetChat, isGone } from './gone'
import { groupKeys, isCachedGroup } from './groups/api'
import { refreshCachedMessage } from './messages/use-message-actions'
import { cachedConversationsOfLead, inboxKeys, upsertCachedItem } from './queries'
import { toolKeys } from './tools-api'
import { setAssistantTyping, setTyping } from './typing'

/*
 * Tiempo real de la bandeja (SSE `message.created`, `conversation.updated` y,
 * `conversation.avatar`, ya redactados por rol
 * en la API). Por cada conversación tocada se pide SOLO su fila (`GET /v1/inbox/:id`) y se
 * reemplaza en la lista (sube al principio si trae mensaje nuevo); si no estaba cargada se
 * recarga la primera página. Los conteos, el sonido y el aviso de la pestaña son de
 * `InboxAlerts` (en todo el panel), no de esta página.
 *
 * `message.updated` (✓ → ✓✓ → ✓✓ azul) refresca la fila igual que el hilo; las tandas van
 * en fila (una respuesta vieja no pisa a una nueva) y la caché nunca retrocede el estado
 * (`delivery.ts`). Si la fila responde 404 (otro asesor eliminó el chat) sale de la lista y, si
 * estaba abierto, se cierra con «Este chat ya no existe». `lead.updated` (p. ej. lead borrado o
 * suprimido, que se lleva sus chats) refresca las filas de ese lead que estén cargadas.
 *
 * Producción: la conexión se cerraba con la pestaña oculta (sin sonido ni mensajes
 * mientras se esperaba la respuesta en otra pestaña) y al volver no se recuperaba lo perdido.
 * Ahora sigue abierta en segundo plano y cada reconexión vuelve a pedir lista y chat. La
 * conexión es la única del bus (`lib/event-bus.ts`), compartida con el resto del panel.
 */

const BATCH_MS = 400

export function useInboxRealtime(openId: string | undefined, openGroup?: string) {
  const qc = useQueryClient()
  const pending = useRef(new Set<string>())
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const openRef = useRef(openId)
  openRef.current = openId
  // Chat de GRUPO abierto (no es una fila de clientes: nunca se pide a `/v1/inbox/:id`).
  const groupRef = useRef(openGroup)
  groupRef.current = openGroup
  const groupList = () => void qc.invalidateQueries({ queryKey: groupKeys.lists() })

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )

  const chain = useRef<Promise<void>>(Promise.resolve())

  // Al volver a la pestaña: chat abierto al día (por si algo se quedó atrás).
  // biome-ignore lint/correctness/useExhaustiveDependencies: un solo oyente por montaje
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      if (openRef.current) touch(openRef.current)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  const flush = async () => {
    const ids = [...pending.current]
    pending.current.clear()
    let reloadList = false
    for (const id of ids) {
      try {
        const item = await api.get(`/v1/inbox/${id}`, { schema: inboxItemSchema })
        // El chat abierto (encabezado, foto, estado) usa su propia consulta: también al día.
        if (qc.getQueryData(inboxKeys.item(id))) qc.setQueryData(inboxKeys.item(id), item)
        if (!upsertCachedItem(qc, item)) reloadList = true
      } catch (err) {
        // 404: eliminado, cerrado o fuera de su vista → se quita (aviso solo si estaba abierto).
        if (isGone(err)) forgetChat(qc, id, { notify: id === openRef.current })
        // Falló la red: se recarga la lista.
        else reloadList = true
      }
    }
    if (reloadList) void qc.invalidateQueries({ queryKey: inboxKeys.lists() })
  }

  const touch = (conversationId: string) => {
    pending.current.add(conversationId)
    // Pestaña oculta: Chrome retrasa los temporizadores (hasta 1 min tras unos minutos oculta) y
    // la fila quedaba congelada: se aplica ya, sin agrupar.
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      chain.current = chain.current.then(flush, flush)
      return
    }
    if (!timer.current) {
      timer.current = setTimeout(() => {
        timer.current = null
        // En fila: una tanda empieza cuando terminó la anterior.
        chain.current = chain.current.then(flush, flush)
      }, BATCH_MS)
    }
  }

  return useEventBus<RealtimeEvent>({
    // La lista sigue al día con la pestaña en segundo plano; al reconectar se pone al día con lo
    // que pasó durante el corte.
    background: true,
    onReconnect: () => {
      void qc.invalidateQueries({ queryKey: inboxKeys.lists() })
      const open = openRef.current
      if (open) {
        touch(open)
        void refreshNewestMessages(qc, open)
      }
      groupList()
      if (groupRef.current) void refreshNewestMessages(qc, groupRef.current)
    },
    events: [
      'message.created',
      'message.updated',
      'conversation.updated',
      'conversation.typing',
      'conversation.avatar',
      'lead.updated',
    ],
    onEvent: ({ data }) => {
      if (typeof data !== 'object' || data === null || !('type' in data)) return
      if (data.type === 'message.created' && data.data.group) {
        // Mensaje de un grupo: su lista (no leídos, último mensaje) y el hilo si está abierto.
        groupList()
        if (data.data.conversationId === groupRef.current) {
          void refreshNewestMessages(qc, data.data.conversationId)
        }
      } else if (data.type === 'message.created') {
        touch(data.data.conversationId)
        if (data.data.role === 'user') {
          // Llegó el mensaje: deja de «escribir».
          setTyping(data.data.conversationId, 'paused')
        } else if (data.data.role === 'assistant') {
          // Salió la respuesta: el «Empleado IA está…» se apaga (si faltan partes, la API
          // vuelve a avisar «escribiendo»).
          setAssistantTyping(data.data.conversationId, 'paused')
        }
        if (data.data.conversationId === openRef.current) {
          void refreshNewestMessages(qc, data.data.conversationId)
        }
      } else if (data.type === 'message.updated') {
        // Multimedia lista, ✓✓, edición, borrado, reacción: solo ESE mensaje.
        const conv = data.data.conversationId
        if (conv === openRef.current || conv === groupRef.current) {
          void refreshCachedMessage(qc, conv, data.data.id)
        }
        // Lo de un grupo no es una fila de clientes.
        if (conv === groupRef.current || isCachedGroup(qc, conv)) return
        if (data.data.change !== 'media') touch(conv)
      } else if (data.type === 'conversation.typing') {
        // «escribiendo…» del cliente y «pensando…» del Empleado IA (en memoria).
        const t = data.data
        if (t.actor === 'assistant') {
          if (t.state !== 'recording') setAssistantTyping(t.conversationId, t.state, t.step)
        } else if (t.state !== 'thinking') {
          setTyping(t.conversationId, t.state)
        }
      } else if (data.type === 'conversation.updated') {
        touch(data.data.id)
      } else if (data.type === 'conversation.avatar') {
        // Foto de perfil nueva o quitada: su fila y su perfil, sin recargar la lista.
        const ids = new Set(cachedConversationsOfLead(qc, data.data.leadId))
        // un chat recién abierto («Nuevo chat») aún no está en la lista cargada; el
        // abierto (encabezado y perfil) también se refresca si es de ese contacto.
        const open = openRef.current
        const openItem = open ? qc.getQueryData<InboxItem>(inboxKeys.item(open)) : undefined
        if (open && openItem?.lead.id === data.data.leadId) ids.add(open)
        for (const id of ids) {
          touch(id)
          void qc.invalidateQueries({ queryKey: toolKeys.profile(id) })
        }
        // Ninguna fila cargada era de ese contacto: la lista se vuelve a pedir.
        if (ids.size === 0) void qc.invalidateQueries({ queryKey: inboxKeys.lists() })
      } else if (data.type === 'lead.updated') {
        // Lead editado, borrado o suprimido: sus filas se refrescan (o salen si ya no están).
        for (const id of cachedConversationsOfLead(qc, data.data.id)) touch(id)
      }
    },
  })
}
