import type { AssistantStep } from '@inmobiliaria/contracts'
import { eq } from 'drizzle-orm'
import type { AppDeps } from '../../../context'
import { conversations } from '../../../db/schema'
import { errorMessage } from '../../../integrations/http'
import { publishEvent } from '../../../realtime/hub'
import type { ResolvedChannel } from '../../whatsapp/channels'
import { botCtx } from '../store'
import { startTypingLoop, TYPING_MAX_MS, TYPING_RENEW_MS, type TypingLoop } from './typing-loop'

/*
 * Lo que el Empleado IA está haciendo en un turno, en los dos lados:
 *
 *  - CLIENTE (WhatsApp por QR, Meta, Instagram/Messenger): «escribiendo…» desde que entra el
 *    turno hasta que sale la respuesta (`typing-loop.ts`), si la inmobiliaria no lo apagó en
 *    Configuración › Bandeja (`assistant_typing`). Nunca se le muestra «pensando» ni el paso.
 *  - CRM (Bandeja, interno): `conversation.typing` con `actor: 'assistant'`: `thinking` (con el
 *    `step` de la herramienta que usa, lo reporta la pasarela con `reportAssistantStep`),
 *    `composing` al redactar y `paused` al terminar. Se repite en cada renovación como latido (la
 *    web lo apaga sola si deja de llegar). Lo recibe solo quien ve conversaciones (matriz de
 *    eventos de contracts); nunca se guarda como mensaje.
 *
 * El turno se registra en memoria por conversación (una sola API: los trabajos y la pasarela
 * corren en el mismo proceso); un paso de una conversación sin turno activo se ignora.
 * Si en una renovación la conversación ya está en pausa, cerrada o la tomó una persona, todo se
 * apaga. Nada de esto hace fallar el turno.
 */

type Deps = Pick<AppDeps, 'data' | 'logger'>

export interface AssistantActivity {
  /** La IA respondió: el CRM pasa a «escribiendo…». */
  writing(): void
  /** Salió una parte y faltan más (la lista y luego la foto): «escribiendo…» otra vez. */
  between(): void
  /** Fin del turno (con o sin respuesta): `paused` al cliente y al CRM. Nunca lanza. */
  end(): Promise<void>
}

export interface ActivityInput {
  tenantId: string
  conversationId: string
  /** Vía y dirección del cliente; null = solo el indicador interno. */
  customer: { channel: ResolvedChannel; to: string; messageId?: string } | null
  /**
   * chat de prueba del módulo Empleado IA (conversación ficticia): el progreso va como
   * `assistant.test_activity` SOLO al administrador que prueba (recurso `assistant`), no a la
   * Bandeja. Sin esto, `conversation.typing` de una conversación real.
   */
  testUserId?: string
  renewMs?: number
  maxMs?: number
}

interface Live {
  tenantId: string
  mode: 'live' | 'test'
  state: 'thinking' | 'composing'
  step?: AssistantStep
  publish(): void
}

const live = new Map<string, Live>()

type Progress = { state: 'thinking' | 'composing' | 'paused'; step?: AssistantStep }

function publishTyping(
  deps: Deps,
  input: Pick<ActivityInput, 'tenantId' | 'conversationId' | 'testUserId'>,
  data: Progress,
): Promise<void> {
  const { tenantId, conversationId, testUserId } = input
  const progress = { state: data.state, ...(data.step ? { step: data.step } : {}) }
  return deps.data
    .withTenant(botCtx(tenantId), (tx) =>
      testUserId
        ? publishEvent(tx, tenantId, 'assistant.test_activity', { userId: testUserId, ...progress })
        : publishEvent(tx, tenantId, 'conversation.typing', {
            conversationId,
            actor: 'assistant',
            ...progress,
          }),
    )
    .catch((err) => {
      deps.logger.debug(
        { err: errorMessage(err), tenantId },
        'actividad del Empleado IA no publicada',
      )
    })
}

/** ¿Sigue el Empleado IA a cargo? (no en pausa, no tomada por una persona, no cerrada). */
async function stillAssistant(deps: Deps, tenantId: string, conversationId: string) {
  const [row] = await deps.data.withTenant(botCtx(tenantId), (tx) =>
    tx
      .select({
        botPaused: conversations.botPaused,
        takenBy: conversations.takenBy,
        status: conversations.status,
      })
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .limit(1),
  )
  return Boolean(row && !row.botPaused && !row.takenBy && row.status !== 'closed')
}

export function startAssistantActivity(deps: Deps, input: ActivityInput): AssistantActivity {
  const { tenantId, conversationId, customer } = input
  let ended = false
  // Los eventos salen EN ORDEN (pensando → paso → escribiendo → fin): cada uno en su transacción.
  let chain: Promise<void> = Promise.resolve()
  const send = (data: Progress) => {
    const snapshot = { state: data.state, ...(data.step ? { step: data.step } : {}) }
    chain = chain.then(() => publishTyping(deps, input, snapshot))
    return chain
  }
  const me: Live = {
    tenantId,
    mode: input.testUserId ? 'test' : 'live',
    state: 'thinking',
    publish: () => void send(me),
  }
  live.set(conversationId, me)
  me.publish()

  const provider = customer?.channel.provider
  const loop: TypingLoop = startTypingLoop({
    renewMs: input.renewMs ?? TYPING_RENEW_MS,
    maxMs: input.maxMs ?? TYPING_MAX_MS,
    composing:
      customer && provider
        ? (durationMs) =>
            provider.sendPresence(customer.to, {
              state: 'composing',
              durationMs,
              ...(customer.messageId ? { messageId: customer.messageId } : {}),
            })
        : undefined,
    paused:
      customer && provider
        ? () => provider.sendPresence(customer.to, { state: 'paused' })
        : undefined,
    heartbeat: async () => {
      if (ended) return false
      if (!input.testUserId && !(await stillAssistant(deps, tenantId, conversationId))) {
        void activity.end()
        return false
      }
      me.publish()
      return true
    },
  })

  const activity: AssistantActivity = {
    writing() {
      if (ended) return
      me.state = 'composing'
      me.step = undefined
      me.publish()
    },
    between() {
      if (ended) return
      loop.kick()
      me.state = 'composing'
      me.step = undefined
      me.publish()
    },
    async end() {
      if (ended) return
      ended = true
      if (live.get(conversationId) === me) live.delete(conversationId)
      await Promise.all([loop.stop(), send({ state: 'paused' })])
    },
  }
  return activity
}

/**
 * La pasarela del asistente informa la herramienta que la IA está usando en ESE turno. Sin turno
 * activo para la conversación, de otro tenant o de otro modo (una credencial de prueba nunca
 * mueve el indicador de un chat real, ni al revés), no se publica nada.
 */
export function reportAssistantStep(
  tenantId: string,
  conversationId: string,
  step: AssistantStep,
  mode: 'live' | 'test' = 'live',
) {
  const turn = live.get(conversationId)
  if (!turn || turn.tenantId !== tenantId || turn.mode !== mode) return false
  turn.state = 'thinking'
  turn.step = step
  turn.publish()
  return true
}
