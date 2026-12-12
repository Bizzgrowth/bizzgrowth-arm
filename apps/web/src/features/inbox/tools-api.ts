import {
  attachmentsPageSchema,
  blockedContactSchema,
  blockResultSchema,
  contactProfileSchema,
  conversationSearchSchema,
  deletedConversationSchema,
  deletedSchema,
  type InboxItem,
  inboxItemSchema,
  inboxLabelSchema,
  inboxSettingsSchema,
  type ProfileAttachmentTab,
  quickReplySchema,
} from '@inmobiliaria/contracts'
import {
  infiniteQueryOptions,
  queryOptions,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query'
import { z } from 'zod'
import { api } from '@/lib/api-client'
import { STALE_TIMES } from '@/lib/stale-times'
import { chatActionError, forgetChat } from './gone'
import { inboxKeys, upsertCachedItem } from './queries'

/*
 * Consultas y acciones de las herramientas de la bandeja: perfil del contacto, adjuntos,
 * búsqueda en el chat, bloqueo, fijar/archivar/no leído, etiquetas, respuestas rápidas, límites y
 * chats eliminados. Viven en la ruta /bandeja (y Configuración › Bandeja): nada en el arranque.
 */

export const toolKeys = {
  profile: (id: string) => [...inboxKeys.all, 'profile', id] as const,
  attachments: (id: string, kind: ProfileAttachmentTab) =>
    [...inboxKeys.all, 'attachments', id, kind] as const,
  search: (id: string, q: string) => [...inboxKeys.all, 'search', id, q] as const,
  blocked: (numberId?: string) => [...inboxKeys.all, 'blocked', numberId ?? 'all'] as const,
  blockedAll: () => [...inboxKeys.all, 'blocked'] as const,
  labels: () => [...inboxKeys.all, 'labels'] as const,
  quickReplies: () => [...inboxKeys.all, 'quick-replies'] as const,
  settings: () => [...inboxKeys.all, 'settings'] as const,
  deleted: () => [...inboxKeys.all, 'deleted'] as const,
}

export const profileQuery = (id: string) =>
  queryOptions({
    queryKey: toolKeys.profile(id),
    queryFn: ({ signal }) =>
      api.get(`/v1/inbox/${id}/profile`, { schema: contactProfileSchema, signal }),
    staleTime: 60_000,
  })

export const attachmentsQuery = (id: string, kind: ProfileAttachmentTab) =>
  infiniteQueryOptions({
    queryKey: toolKeys.attachments(id, kind),
    queryFn: ({ pageParam, signal }) =>
      api.get(`/v1/inbox/${id}/attachments`, {
        query: { kind, limit: 30, cursor: pageParam ?? undefined },
        schema: attachmentsPageSchema,
        signal,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    staleTime: 30_000,
  })

export const searchQuery = (id: string, q: string) =>
  queryOptions({
    queryKey: toolKeys.search(id, q),
    queryFn: ({ signal }) =>
      api.get(`/v1/inbox/${id}/search`, { query: { q }, schema: conversationSearchSchema, signal }),
    enabled: q.trim().length >= 2,
    staleTime: 30_000,
  })

export const blockedQuery = (numberId?: string) =>
  queryOptions({
    queryKey: toolKeys.blocked(numberId),
    queryFn: ({ signal }) =>
      api.get('/v1/inbox/blocked', {
        query: { numberId },
        schema: z.object({ items: z.array(blockedContactSchema) }),
        signal,
      }),
    select: (d) => d.items,
  })

export const labelsQuery = () =>
  queryOptions({
    queryKey: toolKeys.labels(),
    queryFn: ({ signal }) =>
      api.get('/v1/inbox/labels', {
        schema: z.object({ items: z.array(inboxLabelSchema) }),
        signal,
      }),
    staleTime: STALE_TIMES.tenantSettings,
    select: (d) => d.items,
  })

export const quickRepliesQuery = (enabled = true) =>
  queryOptions({
    queryKey: toolKeys.quickReplies(),
    queryFn: ({ signal }) =>
      api.get('/v1/inbox/quick-replies', {
        schema: z.object({ items: z.array(quickReplySchema) }),
        signal,
      }),
    staleTime: STALE_TIMES.tenantSettings,
    select: (d) => d.items,
    enabled,
  })

export const inboxSettingsQuery = () =>
  queryOptions({
    queryKey: toolKeys.settings(),
    queryFn: ({ signal }) => api.get('/v1/inbox/settings', { schema: inboxSettingsSchema, signal }),
    staleTime: STALE_TIMES.tenantSettings,
  })

export const deletedQuery = () =>
  queryOptions({
    queryKey: toolKeys.deleted(),
    queryFn: ({ signal }) =>
      api.get('/v1/inbox/deleted', {
        schema: z.object({ items: z.array(deletedConversationSchema) }),
        signal,
      }),
    select: (d) => d.items,
  })

/** Acción sobre un chat que devuelve su fila: la reemplaza en las listas y refresca conteos. */
function useRowAction<V extends { id: string }>(
  call: (v: V) => Promise<InboxItem>,
  successMessage?: (v: V) => string,
  /** La acción cambia el lugar del chat en la lista (fijar, archivar): se recarga. */
  reload = false,
) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: call,
    // 404 = el chat ya no existe (se quita con aviso suave, sin el error crudo).
    meta: { silentError: true },
    onError: (err, v) => chatActionError(qc, v.id, err),
    onSuccess: (item, v) => {
      const found = upsertCachedItem(qc, item)
      if (!found || reload) void qc.invalidateQueries({ queryKey: inboxKeys.lists() })
      if (successMessage) {
        void import('@/lib/toast').then(({ toast }) => toast.success(successMessage(v)))
      }
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: inboxKeys.countsAll() })
    },
  })
}

const item = { schema: inboxItemSchema }

export const usePin = () =>
  useRowAction(
    (v: { id: string; pinned: boolean }) =>
      api.post(`/v1/conversations/${v.id}/pin`, { pinned: v.pinned }, item),
    (v) => (v.pinned ? 'Chat fijado' : 'Chat desfijado'),
    true,
  )

export const useArchive = () =>
  useRowAction(
    (v: { id: string; archived: boolean }) =>
      api.post(`/v1/conversations/${v.id}/archive`, { archived: v.archived }, item),
    (v) => (v.archived ? 'Chat archivado' : 'Chat desarchivado'),
    true,
  )

export const useMarkUnread = () =>
  useRowAction(
    (v: { id: string }) => api.post(`/v1/conversations/${v.id}/unread`, undefined, item),
    () => 'Marcado como no leído',
  )

export const useSetLabels = () =>
  useRowAction((v: { id: string; labelIds: string[] }) =>
    api.put(`/v1/conversations/${v.id}/labels`, { labelIds: v.labelIds }, item),
  )

export function useBlock() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (v: { id: string; blocked: boolean; reason?: string }) =>
      v.blocked
        ? api.post(
            `/v1/conversations/${v.id}/block`,
            { reason: v.reason || undefined },
            { schema: blockResultSchema },
          )
        : api.delete(`/v1/conversations/${v.id}/block`, { schema: blockResultSchema }),
    meta: { silentError: true },
    onError: (err, v) => chatActionError(qc, v.id, err),
    onSuccess: async (res, v) => {
      const { toast } = await import('@/lib/toast')
      const msg = res.blocked ? 'Contacto bloqueado' : 'Contacto desbloqueado'
      if (res.note) toast.warning(msg, { description: res.note })
      else toast.success(msg)
      void qc.invalidateQueries({ queryKey: toolKeys.profile(v.id) })
      void qc.invalidateQueries({ queryKey: toolKeys.blockedAll() })
      void qc.invalidateQueries({ queryKey: inboxKeys.item(v.id) })
      void qc.invalidateQueries({ queryKey: inboxKeys.lists() })
      void qc.invalidateQueries({ queryKey: inboxKeys.countsAll() })
    },
  })
}

export function useUnblockById() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      api.delete(`/v1/inbox/blocked/${id}`, { schema: blockResultSchema }),
    meta: { successMessage: 'Contacto desbloqueado' },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: toolKeys.blockedAll() })
      void qc.invalidateQueries({ queryKey: inboxKeys.lists() })
      void qc.invalidateQueries({ queryKey: inboxKeys.countsAll() })
    },
  })
}

export function useDeleteChat() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.delete(`/v1/conversations/${id}`, { schema: deletedSchema }),
    meta: {
      successMessage: 'Chat eliminado. Un administrador puede recuperarlo.',
      silentError: true,
    },
    // Ya lo había eliminado otra persona → «Este chat ya no existe» (sin el 404 crudo).
    onError: (err, id) => chatActionError(qc, id, err),
    onSuccess: (_res, id) => {
      // Sale de la lista al instante y la bandeja cierra el chat y el perfil si estaban abiertos.
      forgetChat(qc, id, { notify: false })
      void qc.invalidateQueries({ queryKey: inboxKeys.lists() })
      void qc.invalidateQueries({ queryKey: inboxKeys.countsAll() })
      void qc.invalidateQueries({ queryKey: toolKeys.deleted() })
    },
  })
}

export function useRestoreChat() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      api.post(`/v1/conversations/${id}/restore`, undefined, { schema: inboxItemSchema }),
    meta: { successMessage: 'Chat recuperado: volvió a la bandeja' },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: toolKeys.deleted() })
      void qc.invalidateQueries({ queryKey: inboxKeys.lists() })
      void qc.invalidateQueries({ queryKey: inboxKeys.countsAll() })
    },
  })
}
