import {
  forwardResultSchema,
  type Message,
  type MessagePage,
  messagePageSchema,
  messageSchema,
  starResultSchema,
} from '@inmobiliaria/contracts'
import { type QueryClient, useMutation, useQueryClient } from '@tanstack/react-query'
import type { MessagesCache } from '@/features/leads/messages-cache'
import { leadKeys } from '@/features/leads/queries'
import { api } from '@/lib/api-client'

/*
 * Acciones sobre mensajes de la Bandeja. La respuesta de la API es el mensaje ya
 * actualizado: se reemplaza en la caché del historial sin recargar páginas. Los errores
 * (vía que no lo permite, fuera de plazo) los muestra el toast global con el mensaje de la API.
 * El hilo es el del contacto (varias conversaciones): cada acción va a la conversación
 * DEL MENSAJE (`ownerOf`); la caché sigue siendo la del hilo abierto.
 */

/** Reemplaza (o quita) un mensaje en la caché del historial. */
export function patchCachedMessage(
  qc: QueryClient,
  conversationId: string,
  messageId: string,
  next: Message | null,
) {
  qc.setQueryData<MessagesCache>(leadKeys.messages(conversationId), (d) =>
    d
      ? {
          ...d,
          pages: d.pages.map((p) => ({
            ...p,
            items: next
              ? p.items.map((m) => (m.id === messageId ? next : m))
              : p.items.filter((m) => m.id !== messageId),
          })),
        }
      : d,
  )
}

/**
 * Tiempo real (`message.updated`): vuelve a pedir SOLO ese mensaje (por su fecha, con el cursor)
 * y lo reemplaza. Si no está en la caché no hace nada (se verá al cargar esa página).
 */
export async function refreshCachedMessage(
  qc: QueryClient,
  conversationId: string,
  messageId: string,
) {
  const cache = qc.getQueryData<MessagesCache>(leadKeys.messages(conversationId))
  const current = cache?.pages.flatMap((p) => p.items).find((m) => m.id === messageId)
  if (!current) return
  const before = new Date(new Date(current.createdAt).getTime() + 1).toISOString()
  try {
    const page = await api.get(`/v1/conversations/${conversationId}/messages`, {
      query: { before, limit: 5, order: 'desc', thread: 'contact' },
      schema: messagePageSchema,
    })
    const fresh = page.items.find((m) => m.id === messageId)
    // No vino: ya no es visible para esta persona → se quita del historial.
    patchCachedMessage(qc, conversationId, messageId, fresh ?? null)
  } catch {
    // Silencioso: el siguiente evento o recarga lo corrige.
  }
}

/**
 * Conversación a la que pertenece un mensaje del hilo (las anteriores del contacto tienen
 * otro id). Se busca en el historial y en la lista de eliminados; si no está, la del hilo.
 */
export function ownerOf(qc: QueryClient, conversationId: string, messageId: string): string {
  const thread = qc.getQueryData<MessagesCache>(leadKeys.messages(conversationId))?.pages ?? []
  const hidden = qc.getQueryData<MessagePage>(['inbox', 'hidden', conversationId])
  const all = [...thread.flatMap((p) => p.items), ...(hidden?.items ?? [])]
  return all.find((m) => m.id === messageId)?.conversationId ?? conversationId
}

/** Ruta de un mensaje en SU conversación. */
export const messagePath = (qc: QueryClient, conversationId: string, messageId: string) =>
  `/v1/conversations/${ownerOf(qc, conversationId, messageId)}/messages/${messageId}`

export function useMessageActions(conversationId: string) {
  const qc = useQueryClient()
  const base = (_thread: string, m: string) => messagePath(qc, conversationId, m)
  const apply = (msg: Message) => patchCachedMessage(qc, conversationId, msg.id, msg)
  const react = useMutation({
    mutationFn: (v: { id: string; emoji: string | null }) =>
      api.put(
        `${base(conversationId, v.id)}/reaction`,
        { emoji: v.emoji },
        { schema: messageSchema },
      ),
    onSuccess: apply,
  })
  const edit = useMutation({
    mutationFn: (v: { id: string; content: string }) =>
      api.patch(base(conversationId, v.id), { content: v.content }, { schema: messageSchema }),
    meta: { successMessage: 'Mensaje editado' },
    onSuccess: apply,
  })
  const remove = useMutation({
    mutationFn: (v: { id: string; scope: 'me' | 'everyone' }) =>
      api.delete(base(conversationId, v.id), { query: { for: v.scope }, schema: messageSchema }),
    meta: { successMessage: 'Mensaje eliminado' },
    // En los dos casos el mensaje queda en el hilo (etiqueta o marca de oculto).
    onSuccess: apply,
  })
  const restore = useMutation({
    mutationFn: (id: string) =>
      api.post(`${base(conversationId, id)}/restore`, undefined, { schema: messageSchema }),
    meta: { successMessage: 'Mensaje restaurado' },
    onSuccess: (msg) => {
      apply(msg)
      void qc.invalidateQueries({ queryKey: ['inbox', 'hidden', conversationId] })
    },
  })
  // «⚠ No se entregó → Reintentar» (mismo mensaje, por la vía activa).
  const retry = useMutation({
    mutationFn: (id: string) =>
      api.post(`${base(conversationId, id)}/retry`, undefined, { schema: messageSchema }),
    meta: { successMessage: 'Reintentando el envío' },
    onSuccess: apply,
  })
  const star = useMutation({
    mutationFn: (v: { id: string; starred: boolean }) =>
      api.put(
        `${base(conversationId, v.id)}/star`,
        { starred: v.starred },
        { schema: starResultSchema },
      ),
    onMutate: (v) => {
      const cache = qc.getQueryData<MessagesCache>(leadKeys.messages(conversationId))
      const msg = cache?.pages.flatMap((p) => p.items).find((m) => m.id === v.id)
      if (msg) apply({ ...msg, starred: v.starred })
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: ['inbox', 'starred'] }),
  })
  const forward = useMutation({
    mutationFn: (v: { id: string; conversationIds: string[] }) =>
      api.post(
        `${base(conversationId, v.id)}/forward`,
        { conversationIds: v.conversationIds },
        { schema: forwardResultSchema },
      ),
    meta: { successMessage: 'Mensaje reenviado' },
  })
  return { react, edit, remove, restore, star, forward, retry }
}
