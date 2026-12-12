import {
  type InboxItem,
  type ReplySuggestion,
  replySuggestionSchema,
  type SuggestTrigger,
} from '@inmobiliaria/contracts'
import { useInfiniteQuery, useMutation } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useSession } from '@/features/auth/session'
import { messagesInfiniteQuery } from '@/features/leads/queries'
import { api, isApiError } from '@/lib/api-client'
import { useInboxSettings } from '../messages/context'

/*
 * Respuesta sugerida por la IA para el asesor. Un BORRADOR: nunca se envía solo; «Usar» lo
 * pone en el cuadro de texto. Se pide con el botón o, si la inmobiliaria lo encendió
 * (`ai_reply_suggest_on_take`), sola al tomar el chat o al abrir uno que atiendes cuyo último
 * mensaje es del cliente (una vez por mensaje en la sesión: la API además la reutiliza sin gastar).
 */

/** Mensajes del cliente para los que ya se pidió la automática (la sesión entera). */
const autoAsked = new Set<string>()

/** Solo pruebas. */
export const resetAutoSuggest = () => autoAsked.clear()

export type SuggestionState =
  | { status: 'idle' }
  | { status: 'loading'; trigger: SuggestTrigger }
  | { status: 'ready'; data: ReplySuggestion }
  | { status: 'error'; message: string; limit: boolean }

export function useReplySuggestion(item: InboxItem, enabled: boolean) {
  const me = useSession()?.user.id
  const settings = useInboxSettings()
  const { data } = useInfiniteQuery(messagesInfiniteQuery(item.conversationId))
  const last = data?.pages[0]?.items.filter((m) => m.role !== 'system' && !m.deletedAt).at(-1)
  const lastClientId = last?.role === 'user' ? last.id : null
  const [state, setState] = useState<SuggestionState>({ status: 'idle' })
  const mine = Boolean(me && item.takenBy?.id === me)
  const wasMine = useRef(mine)

  const mutation = useMutation({
    mutationFn: (v: { trigger: SuggestTrigger; fresh: boolean }) =>
      api.post(`/v1/conversations/${item.conversationId}/suggest-reply`, v, {
        schema: replySuggestionSchema,
      }),
    meta: { silentError: true },
    onMutate: (v) => setState({ status: 'loading', trigger: v.trigger }),
    onSuccess: (d) => setState({ status: 'ready', data: d }),
    onError: (err) =>
      setState({
        status: 'error',
        message: isApiError(err)
          ? err.message
          : 'No se pudo preparar la sugerencia. Inténtalo de nuevo.',
        limit: isApiError(err) && err.code === 'AI_SUGGEST_LIMIT',
      }),
  })
  const { mutate } = mutation

  const request = useCallback(
    (trigger: SuggestTrigger = 'button', fresh = false) => mutate({ trigger, fresh }),
    [mutate],
  )
  const dismiss = useCallback(() => setState({ status: 'idle' }), [])

  // Cambiar de chat limpia lo que había.
  // biome-ignore lint/correctness/useExhaustiveDependencies: solo al cambiar de conversación
  useEffect(() => setState({ status: 'idle' }), [item.conversationId])

  // Automática: al tomar el chat (o al abrir uno tuyo) con el último mensaje del cliente.
  useEffect(() => {
    const justTook = mine && !wasMine.current
    wasMine.current = mine
    if (!enabled || !settings.ai_reply_suggest_on_take || !mine || !lastClientId) return
    const key = `${item.conversationId}:${lastClientId}`
    if (autoAsked.has(key)) return
    autoAsked.add(key)
    request(justTook ? 'take' : 'open')
  }, [enabled, settings.ai_reply_suggest_on_take, mine, lastClientId, item.conversationId, request])

  const stale =
    state.status === 'ready' && lastClientId !== null && state.data.forMessageId !== lastClientId
  return { state, request, dismiss, stale, canSuggest: enabled && lastClientId !== null }
}
