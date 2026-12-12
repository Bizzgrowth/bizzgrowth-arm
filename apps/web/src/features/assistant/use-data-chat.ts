import { useQuery } from '@tanstack/react-query'
import { useCallback, useEffect, useState } from 'react'
import { isApiError } from '@/lib/api-client'
import { chatHistoryQueryOptions, useClearChatHistory, useSendChatMessage } from './api'
import type { ChatMessage } from './components/chat-message'
import { notifyAssistantReply } from './store'

export type Availability = 'ok' | 'not_configured' | 'unavailable'

export const CHAT_MAX_LEN = 2000

export function chatErrorInfo(error: unknown): { message: string; availability?: Availability } {
  if (isApiError(error)) {
    if (error.code === 'INTEGRATION_NOT_CONFIGURED') {
      return {
        message: 'La IA no está configurada para tu inmobiliaria.',
        availability: 'not_configured',
      }
    }
    if (error.status === 503) {
      return {
        message: 'El servicio de IA no está disponible en este momento. Intenta en unos minutos.',
        availability: 'unavailable',
      }
    }
    if (error.status === 429) {
      return { message: 'Hiciste muchas preguntas seguidas. Espera un minuto e intenta de nuevo.' }
    }
    return { message: error.message }
  }
  return { message: 'No pudimos obtener una respuesta. Intenta de nuevo.' }
}

let seq = 0
const nextId = (prefix: string) => `${prefix}-${Date.now()}-${++seq}`

/**
 * Estado de la conversación: historial de la API (una vez), mensajes nuevos, envío, errores en
 * línea y disponibilidad de la IA. Vive en el chat montado en el layout: cerrar la ventana o
 * cambiar de página no lo reinicia.
 */
export function useDataChat(canChat: boolean) {
  const history = useQuery({ ...chatHistoryQueryOptions(), enabled: canChat })
  const send = useSendChatMessage()
  const clear = useClearChatHistory()
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [hydrated, setHydrated] = useState(false)
  const [availability, setAvailability] = useState<Availability>('ok')

  useEffect(() => {
    if (hydrated || !history.data) return
    setMessages(
      history.data.messages.map((msg) => ({
        id: msg.id,
        role: msg.role,
        content: msg.content,
        sql: msg.sqlQuery,
        createdAt: msg.createdAt,
      })),
    )
    setHydrated(true)
  }, [history.data, hydrated])

  const pending = send.isPending
  const mutate = send.mutate
  const ask = useCallback(
    (text: string): boolean => {
      const message = text.trim().slice(0, CHAT_MAX_LEN)
      if (!message || pending || availability !== 'ok' || !canChat) return false
      setMessages((prev) => [
        ...prev,
        { id: nextId('u'), role: 'user', content: message, createdAt: new Date().toISOString() },
      ])
      mutate(message, {
        onSuccess: (answer) => {
          setMessages((prev) => [
            ...prev,
            {
              id: nextId('a'),
              role: 'assistant',
              content: answer.response,
              sql: answer.query,
              columns: answer.columns,
              rows: answer.rows,
              createdAt: new Date().toISOString(),
            },
          ])
          notifyAssistantReply()
        },
        onError: (error) => {
          const info = chatErrorInfo(error)
          if (info.availability) setAvailability(info.availability)
          setMessages((prev) => [
            ...prev,
            {
              id: nextId('e'),
              role: 'assistant',
              content: info.message,
              error: true,
              createdAt: new Date().toISOString(),
            },
          ])
          notifyAssistantReply()
        },
      })
      return true
    },
    [pending, availability, canChat, mutate],
  )

  const clearMutate = clear.mutate
  const reset = useCallback(
    (onDone?: () => void) =>
      clearMutate(undefined, {
        onSuccess: () => {
          setMessages([])
          onDone?.()
        },
      }),
    [clearMutate],
  )

  return {
    messages,
    loadingHistory: history.isPending && canChat,
    historyError: history.isError ? chatErrorInfo(history.error) : null,
    pending,
    availability,
    retryAvailability: () => setAvailability('ok'),
    ask,
    reset,
    clearing: clear.isPending,
  }
}

export type DataChatState = ReturnType<typeof useDataChat>
