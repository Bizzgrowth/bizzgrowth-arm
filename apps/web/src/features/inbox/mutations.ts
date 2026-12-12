import {
  type AssistantResume,
  aiReplyResultSchema,
  conversationReadResultSchema,
  conversationTemplateResultSchema,
  type InboxItem,
  inboxItemSchema,
  releaseConversationResultSchema,
} from '@inmobiliaria/contracts'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { refreshNewestMessages } from '@/features/leads/messages-cache'
import { api } from '@/lib/api-client'
import { toast } from '@/lib/toast'
import { chatActionError, forgetChat, isGone } from './gone'
import { inboxKeys, refreshInboxItem, upsertCachedItem } from './queries'

/*
 * Acciones de la bandeja. La respuesta de texto reutiliza `useSendMessage` de leads (misma
 * caché del historial y mismo envío optimista); aquí solo lo propio de la bandeja.
 */

/** Marca leída (estado personal). Optimista: el punto de "sin leer" se apaga al abrir. */
export function useMarkRead() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (item: InboxItem) =>
      api.post(`/v1/conversations/${item.conversationId}/read`, undefined, {
        schema: conversationReadResultSchema,
      }),
    onMutate: (item) => {
      if (item.unread) upsertCachedItem(qc, { ...item, unread: false })
    },
    meta: { silentError: true },
    // Abrirlo y que ya no exista (lo eliminó otra persona): se quita con aviso suave.
    onError: (err, item) => {
      if (isGone(err)) forgetChat(qc, item.conversationId, { notify: true })
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: inboxKeys.countsAll() }),
  })
}

/** Tomar: "la atiendo yo" (el asistente se pausa hasta soltarla). */
export function useTakeConversation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (v: { id: string; force?: boolean }) =>
      api.post(
        `/v1/conversations/${v.id}/take`,
        { force: v.force ?? false },
        { schema: inboxItemSchema },
      ),
    meta: {
      successMessage: 'Conversación tomada: el Empleado IA queda en pausa',
      silentError: true,
    },
    onError: (err, v) => chatActionError(qc, v.id, err),
    onSuccess: (item) => upsertCachedItem(qc, item),
    onSettled: () => void qc.invalidateQueries({ queryKey: inboxKeys.countsAll() }),
  })
}

/**
 * Aviso al devolverle el chat según lo que hará con lo pendiente del cliente: lo responde
 * ahora, espera porque el mensaje es viejo, o (lo demás) solo la confirmación de siempre.
 */
export function resumeNotice(r: AssistantResume): { kind: 'success' | 'info'; text: string } {
  if (r.action === 'reply') {
    return { kind: 'success', text: 'El Empleado IA va a responder el mensaje pendiente' }
  }
  if (r.action === 'stale') {
    return {
      kind: 'info',
      text: `El último mensaje del cliente tiene ${r.hours ?? 0} h: el Empleado IA esperará a que vuelva a escribir`,
    }
  }
  return { kind: 'success', text: 'Conversación devuelta al Empleado IA' }
}

/** Soltar: devolver al asistente (si quedó algo del cliente sin responder, lo atiende). */
export function useReleaseConversation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (v: { id: string }) =>
      api.post(`/v1/conversations/${v.id}/release`, undefined, {
        schema: releaseConversationResultSchema,
      }),
    meta: { silentError: true },
    onError: (err, v) => chatActionError(qc, v.id, err),
    onSuccess: ({ assistantResume, ...item }) => {
      upsertCachedItem(qc, item)
      const notice = resumeNotice(assistantResume)
      toast[notice.kind](notice.text)
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: inboxKeys.countsAll() }),
  })
}

/**
 * «No es spam»: quita la marca y el Empleado IA vuelve a atender el chat (si quedó algo del
 * cliente sin responder, lo atiende). El chat sale del filtro «Spam» y vuelve a «Todas».
 */
export function useNotSpam() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (v: { id: string }) =>
      api.post(`/v1/conversations/${v.id}/not-spam`, undefined, {
        schema: releaseConversationResultSchema,
      }),
    meta: { silentError: true },
    onError: (err, v) => chatActionError(qc, v.id, err),
    onSuccess: ({ assistantResume, ...item }) => {
      upsertCachedItem(qc, item)
      toast.success(
        assistantResume.action === 'reply'
          ? 'Listo, no es spam: el Empleado IA va a responder lo pendiente'
          : 'Listo, no es spam: el Empleado IA vuelve a atender este chat',
      )
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: inboxKeys.all }),
  })
}

/**
 * «Responder con IA» tras una falla: vuelve a correr el turno del Empleado IA. Si vuelve a
 * fallar, el error de la API («La IA no respondió: …») sale tal cual como aviso.
 */
export function useAiReply(conversationId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () =>
      api.post(`/v1/conversations/${conversationId}/ai-reply`, undefined, {
        schema: aiReplyResultSchema,
      }),
    onSuccess: (r) => {
      if (r.status === 'replied') toast.success('El Empleado IA respondió')
      else if (r.status === 'queued') toast.info('El Empleado IA responderá en unos segundos')
      else toast.info(r.reason ?? 'El Empleado IA decidió no responder')
    },
    onSettled: () => {
      void refreshNewestMessages(qc, conversationId)
      void refreshInboxItem(qc, conversationId)
    },
  })
}

/** Plantilla de reapertura (`retomar_conversacion`), una vez hasta que el cliente responda. */
export function useSendReopenTemplate(conversationId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () =>
      api.post(`/v1/conversations/${conversationId}/template`, undefined, {
        schema: conversationTemplateResultSchema,
      }),
    meta: { successMessage: 'Mensaje de reapertura enviado', silentError: true },
    onError: (err) => chatActionError(qc, conversationId, err),
    onSettled: () => {
      void refreshNewestMessages(qc, conversationId)
      void refreshInboxItem(qc, conversationId)
    },
  })
}
