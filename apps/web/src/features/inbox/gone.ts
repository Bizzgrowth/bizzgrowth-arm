import type { QueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { isApiError } from '@/lib/api-client'
import { inboxKeys, removeCachedItem } from './queries'

/*
 * Chat que ya no existe. Si otro asesor lo eliminó (o se borró el lead), una acción sobre
 * él responde 404 («Recurso no encontrado», el mismo de un recurso ajeno). La web no muestra ese
 * error crudo: quita la fila de la lista, la bandeja cierra el chat y el perfil si estaban
 * abiertos (`useChatGone`) y avisa con suavidad «Este chat ya no existe». Lo mismo cuando el
 * tiempo real descubre que la fila ya no está (`GET /v1/inbox/:id` → 404).
 */

type Listener = (id: string) => void
const listeners = new Set<Listener>()

export const CHAT_GONE_MESSAGE = 'Este chat ya no existe'

export const isGone = (err: unknown) => isApiError(err) && err.status === 404

// sonner bajo demanda (como en `query-client.ts`). El id evita dos avisos del mismo chat.
const toast = (kind: 'info' | 'error', message: string, id?: string) =>
  void import('@/lib/toast').then(({ toast: t }) => t[kind](message, id ? { id } : undefined))

/** Saca el chat de la lista y avisa a la bandeja (cierra el chat/perfil si es el abierto). */
export function forgetChat(qc: QueryClient, id: string, { notify }: { notify: boolean }) {
  removeCachedItem(qc, id)
  for (const listener of listeners) listener(id)
  void qc.invalidateQueries({ queryKey: inboxKeys.countsAll() })
  if (notify) toast('info', CHAT_GONE_MESSAGE, `chat-gone-${id}`)
}

/** La bandeja escucha qué chats desaparecieron (para cerrar el abierto). */
export function useChatGone(onGone: (id: string) => void) {
  const ref = useRef(onGone)
  ref.current = onGone
  useEffect(() => {
    const listener: Listener = (id) => ref.current(id)
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }, [])
}

/**
 * Error de una acción sobre un chat (las mutaciones llevan `meta.silentError`): 404 → el chat ya
 * no existe; cualquier otro, el mismo toast que el genérico.
 */
export function chatActionError(qc: QueryClient, id: string, err: unknown) {
  if (isGone(err)) {
    forgetChat(qc, id, { notify: true })
    return
  }
  toast('error', err instanceof Error ? err.message : 'Ocurrió un error inesperado')
}
