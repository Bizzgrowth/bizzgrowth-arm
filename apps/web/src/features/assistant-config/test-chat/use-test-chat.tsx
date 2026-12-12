import type {
  AssistantTestChatResult,
  AssistantTestTarget,
  RealtimeEvent,
} from '@inmobiliaria/contracts'
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { AssistantActivity } from '@/components/shared/assistant-activity/steps'
import { useSession } from '@/features/auth/session'
import { useEventBus } from '@/lib/event-bus'
import { resetTestChat, sendTestMessage } from '../api'

/*
 * Conversación del «Probar» del módulo: la sesión vive en la API (por admin, 1 h); aquí solo lo
 * que se ve. Un contexto en la página la comparte entre el chat al lado del lienzo y la pestaña
 * Probar (misma conversación en los dos).
 */

export type ChatMessage =
  | { id: string; role: 'user'; text: string }
  | { id: string; role: 'system'; text: string }
  | { id: string; role: 'assistant'; text: string; result: AssistantTestChatResult }

interface TestChatValue {
  messages: ChatMessage[]
  target: AssistantTestTarget
  setTarget: (t: AssistantTestTarget) => void
  sending: boolean
  /** Lo que hace el Empleado IA mientras responde (pensando, el paso, escribiendo). */
  activity: AssistantActivity | null
  error: string | null
  send: (text: string) => Promise<void>
  /** Probar la voz aunque no toque por la regla (porcentaje / audio del cliente). */
  forceVoice: boolean
  setForceVoice: (v: boolean) => void
  reset: () => Promise<void>
  /** Respuesta elegida para ver su traza (por defecto, la última). */
  selectedId: string | null
  select: (id: string) => void
}

const Ctx = createContext<TestChatValue | null>(null)

let seq = 0
const nextId = () => `m${++seq}`

export function TestChatProvider({ children }: { children: ReactNode }) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [target, setTargetState] = useState<AssistantTestTarget>('draft')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [forceVoice, setForceVoice] = useState(false)
  const forceVoiceRef = useRef(forceVoice)
  forceVoiceRef.current = forceVoice
  const targetRef = useRef(target)
  targetRef.current = target
  const [activity, setActivity] = useState<AssistantActivity | null>(null)
  const sendingRef = useRef(false)
  const me = useSession()?.user.id
  // El paso en vivo (`assistant.test_activity`): solo el de quien prueba y mientras espera.
  useEventBus<RealtimeEvent>({
    events: ['assistant.test_activity'],
    enabled: Boolean(me),
    onEvent: ({ data }) => {
      if (data?.type !== 'assistant.test_activity' || data.data.userId !== me) return
      if (!sendingRef.current) return
      const { state, step } = data.data
      setActivity(state === 'paused' ? null : { state, ...(step ? { step } : {}) })
    },
  })

  const send = useCallback(async (text: string) => {
    const message = text.trim()
    if (!message) return
    setError(null)
    setMessages((m) => [...m, { id: nextId(), role: 'user', text: message }])
    setSending(true)
    sendingRef.current = true
    setActivity({ state: 'thinking' })
    try {
      const result = await sendTestMessage({
        message,
        config: targetRef.current,
        ...(forceVoiceRef.current ? { forceVoice: true } : {}),
      })
      const id = nextId()
      setMessages((m) => [
        ...m,
        ...(result.privacyNotice
          ? [{ id: nextId(), role: 'system' as const, text: result.privacyNotice }]
          : []),
        { id, role: 'assistant', text: result.response, result },
      ])
      setSelectedId(id)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo enviar el mensaje')
    } finally {
      sendingRef.current = false
      setActivity(null)
      setSending(false)
    }
  }, [])

  const reset = useCallback(async () => {
    setMessages([])
    setSelectedId(null)
    setError(null)
    await resetTestChat().catch(() => undefined)
  }, [])

  const setTarget = useCallback(
    (t: AssistantTestTarget) => {
      setTargetState(t)
      // Otra configuración = conversación nueva (no se mezclan respuestas de dos versiones).
      void reset()
    },
    [reset],
  )

  const value = useMemo(
    () => ({
      messages,
      target,
      setTarget,
      sending,
      activity,
      error,
      send,
      forceVoice,
      setForceVoice,
      reset,
      selectedId,
      select: setSelectedId,
    }),
    [messages, target, setTarget, sending, activity, error, send, forceVoice, reset, selectedId],
  )
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useTestChat(): TestChatValue {
  const value = useContext(Ctx)
  if (!value) throw new Error('useTestChat fuera de TestChatProvider')
  return value
}
