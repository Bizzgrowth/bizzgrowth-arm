import { type AssistantStep, typingResultSchema } from '@inmobiliaria/contracts'
import { useCallback, useRef, useSyncExternalStore } from 'react'
import { TypingDots } from '@/components/shared/assistant-activity/activity-label'
import type { AssistantActivity } from '@/components/shared/assistant-activity/steps'
import { api } from '@/lib/api-client'

/*
 * «Escribiendo…» y, lo que hace el Empleado IA, en memoria por conversación:
 *  - Del cliente: SSE `conversation.typing` con `actor: 'customer'` (Evolution `PRESENCE_UPDATE`)
 *    → caduca solo (si se pierde el «paused», a los 8 s). Lo muestran la cabecera, el hilo y la
 *    fila de la lista, en vez de la vista previa.
 *  - Del Empleado IA: `actor: 'assistant'` con `thinking` (y el paso) o `composing`; la API lo
 *    repite cada ~12 s como latido y manda `paused` al terminar. Caduca a los 30 s si deja de
 *    llegar; se apaga también al llegar su mensaje. Es interno: el cliente nunca lo ve.
 *  - Del asesor: mientras escribe, `POST /v1/conversations/:id/typing` cada 4 s como máximo
 *    (el cliente ve «escribiendo…» en WhatsApp; Configuración › Bandeja lo puede apagar).
 */

export type TypingState = 'composing' | 'recording'

const EXPIRES_MS = 8_000
const ASSISTANT_EXPIRES_MS = 30_000
type Timer = ReturnType<typeof setTimeout>
const state = new Map<string, { s: TypingState; timer: Timer }>()
const assistant = new Map<string, { a: AssistantActivity; timer: Timer }>()
const listeners = new Set<() => void>()
const emit = () => {
  for (const l of listeners) l()
}

export function setTyping(conversationId: string, s: TypingState | 'paused') {
  const prev = state.get(conversationId)
  if (prev) clearTimeout(prev.timer)
  if (s === 'paused') {
    if (prev) {
      state.delete(conversationId)
      emit()
    }
    return
  }
  const timer = setTimeout(() => setTyping(conversationId, 'paused'), EXPIRES_MS)
  state.set(conversationId, { s, timer })
  if (prev?.s !== s) emit()
}

/** El Empleado IA piensa (con su paso), escribe o terminó (`paused`). */
export function setAssistantTyping(
  conversationId: string,
  s: 'thinking' | 'composing' | 'paused',
  step?: AssistantStep,
) {
  const prev = assistant.get(conversationId)
  if (prev) clearTimeout(prev.timer)
  if (s === 'paused') {
    if (prev) {
      assistant.delete(conversationId)
      emit()
    }
    return
  }
  const timer = setTimeout(() => setAssistantTyping(conversationId, 'paused'), ASSISTANT_EXPIRES_MS)
  const same = prev && prev.a.state === s && prev.a.step === step
  // El mismo objeto mientras no cambie (useSyncExternalStore compara por referencia).
  assistant.set(conversationId, {
    a: same ? prev.a : { state: s, ...(step ? { step } : {}) },
    timer,
  })
  if (!same) emit()
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** Lo que el cliente está haciendo ahora en esa conversación (o null). */
export function useTyping(conversationId: string | undefined): TypingState | null {
  return useSyncExternalStore(
    subscribe,
    () => (conversationId ? (state.get(conversationId)?.s ?? null) : null),
    () => null,
  )
}

/** Lo que el Empleado IA está haciendo en esa conversación (o null). */
export function useAssistantTyping(conversationId: string | undefined): AssistantActivity | null {
  return useSyncExternalStore(
    subscribe,
    () => (conversationId ? (assistant.get(conversationId)?.a ?? null) : null),
    () => null,
  )
}

/** «escribiendo…» / «grabando audio…» con los tres puntos (color del texto que lo rodea). */
export function TypingLabel({ state: s }: { state: TypingState }) {
  return (
    <span className="inline-flex items-center gap-1 font-medium text-primary">
      {s === 'recording' ? 'grabando audio' : 'escribiendo'}
      <TypingDots />
    </span>
  )
}

const PING_MS = 4_000

/** El asesor está escribiendo: avisa a la API (limitado; los errores no importan). */
export function useTypingPing(conversationId: string, enabled: boolean) {
  const last = useRef(0)
  return useCallback(() => {
    if (!enabled) return
    const now = Date.now()
    if (now - last.current < PING_MS) return
    last.current = now
    void api
      .post(`/v1/conversations/${conversationId}/typing`, undefined, {
        schema: typingResultSchema,
      })
      .catch(() => {})
  }, [conversationId, enabled])
}
