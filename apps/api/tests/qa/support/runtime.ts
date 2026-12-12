import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { AiClient } from '../../../src/integrations/ai/client'
import type { JobHandler, MemoryQueue, QueueName } from '../../../src/integrations/runtime'
import type { fakeProvider } from '../../../src/integrations/testing'
import { QA } from './config'

/*
 * Piezas de ejecución REAL de la campaña:
 *  - cola en memoria que corre cada trabajo a su hora (como pg-boss: `startAfterSeconds` real) y
 *    lleva la cuenta de lo que está pendiente o corriendo (para saber cuándo «se calmó» un chat);
 *  - proveedor de WhatsApp falso con la hora de cada envío;
 *  - cliente de IA real envuelto para registrar cada llamada (entrada, salida, tokens, duración).
 */

export interface TrackedJob {
  name: QueueName
  key: string
  state: 'waiting' | 'running'
}

/**
 * Como pg-boss en producción: a lo sumo JOB_REPLY_CONCURRENCY (6) respuestas a la vez por proceso
 * (cada una RESERVA una conexión del pool de sistema mientras espera a la IA).
 */
export function realTimeQueue(limits: Partial<Record<QueueName, number>> = {}) {
  const running = new Map<QueueName, number>()
  const slot = async (name: QueueName) => {
    const max = limits[name]
    if (!max) return
    while ((running.get(name) ?? 0) >= max) await new Promise((r) => setTimeout(r, 200))
    running.set(name, (running.get(name) ?? 0) + 1)
  }
  const free = (name: QueueName) => {
    if (limits[name]) running.set(name, (running.get(name) ?? 1) - 1)
  }
  const handlers = new Map<QueueName, JobHandler>()
  const singletons = new Set<string>()
  const live = new Set<TrackedJob>()
  const errors: { name: QueueName; message: string }[] = []

  const queue: MemoryQueue = {
    kind: 'memory',
    pending: [],
    register(name, handler) {
      handlers.set(name, handler)
    },
    clear() {
      singletons.clear()
    },
    async runAll() {
      return 0
    },
    async send(name, data, o = {}) {
      const single = o.singletonKey ? `${name}:${o.singletonKey}` : null
      if (single && singletons.has(single)) return
      if (single) singletons.add(single)
      const job: TrackedJob = { name, key: JSON.stringify(data), state: 'waiting' }
      live.add(job)
      setTimeout(
        async () => {
          await slot(name)
          if (single) singletons.delete(single)
          job.state = 'running'
          try {
            await handlers.get(name)?.(data)
          } catch (e) {
            errors.push({ name, message: e instanceof Error ? e.message : String(e) })
          } finally {
            free(name)
            live.delete(job)
          }
        },
        (o.startAfterSeconds ?? 0) * 1000,
      )
    },
  }
  /** ¿Hay trabajos vivos que mencionen este texto (teléfono, grupo…)? */
  const busy = (needle: string) => [...live].some((j) => j.key.includes(needle))
  return { queue, busy, errors, live }
}

export type Provider = ReturnType<typeof fakeProvider>

const WITH_ID = new Set(['text', 'media', 'options', 'group', 'template'])

/**
 * Hora e id de cada envío del proveedor falso (mismo índice que `provider.sent`). El falso hace
 * `sent.push(…)` y, en el mismo paso síncrono, `wamid-${++counter}`: el id es el siguiente.
 */
export function stampSends(provider: Provider) {
  const at: number[] = []
  const ids: (string | null)[] = []
  const original = provider.sent.push.bind(provider.sent)
  provider.sent.push = (...items) => {
    let next = provider.state.counter
    for (const s of items) {
      at.push(Date.now())
      ids.push(WITH_ID.has(s.kind) ? `wamid-${++next}` : null)
    }
    return original(...items)
  }
  return { at, ids }
}

export interface AiCall {
  kind: 'agent' | 'copilot' | 'memory' | 'media' | 'other'
  key: string
  at: number
  ms: number
  input: string
  output: Record<string, unknown>
  tokensIn: number
  tokensOut: number
  tokensThought: number
  model: string
  error?: string
}

export function recordingAi(real: AiClient) {
  const calls: AiCall[] = []
  const wrap = async <T>(
    base: Omit<
      AiCall,
      'at' | 'ms' | 'output' | 'tokensIn' | 'tokensOut' | 'tokensThought' | 'model'
    >,
    fn: () => Promise<T>,
    pick: (r: T) => { output: Record<string, unknown>; usage: unknown },
  ): Promise<T> => {
    const at = Date.now()
    try {
      const r = await fn()
      const { output, usage } = pick(r)
      const u = (usage ?? {}) as Record<string, unknown>
      calls.push({
        ...base,
        at,
        ms: Date.now() - at,
        output,
        tokensIn: Number(u.tokens_in ?? 0),
        tokensOut: Number(u.tokens_out ?? 0),
        tokensThought: Number(u.tokens_thought ?? 0),
        model: String(u.model ?? ''),
      })
      return r
    } catch (e) {
      calls.push({
        ...base,
        at,
        ms: Date.now() - at,
        output: {},
        tokensIn: 0,
        tokensOut: 0,
        tokensThought: 0,
        model: '',
        error: e instanceof Error ? e.message : String(e),
      })
      throw e
    }
  }
  const ai: AiClient = {
    ...real,
    get configured() {
      return real.configured
    },
    runAgent: (req, o) =>
      wrap(
        { kind: 'agent', key: req.lead?.phone ?? '', input: req.inbound.text },
        () => real.runAgent(req, o),
        (r) => ({
          output: {
            reply: r.reply_text,
            actions: r.actions_performed,
            escalated: r.escalated,
            skipped: r.skipped_reason,
            fallback: r.fallback,
            media: r.media.map((m) => m.urls.length),
            tools: r.tool_trace,
            rounds: r.usage?.rounds,
            toolCalls: r.usage?.tool_calls,
            aiMs: r.usage?.duration_ms,
            deadline: r.usage?.deadline_hit,
            attempts: r.usage?.attempts,
            noReply: r.no_reply_reason,
          },
          usage: r.usage,
        }),
      ),
    runCopilot: (req) =>
      wrap(
        { kind: 'copilot', key: req.member.name, input: req.message.text },
        () => (real.runCopilot ? real.runCopilot(req) : Promise.reject(new Error('sin copiloto'))),
        (r) => {
          // Pedido que la IA no supo convertir en intención: se guarda (datos ficticios) para
          // reproducirlo contra el modelo y ver su salida cruda (`.cache/qa/copiloto-invalido-*.json`).
          if (r.error === 'invalid') {
            mkdirSync(QA.outDir, { recursive: true })
            writeFileSync(
              path.join(QA.outDir, `copiloto-invalido-${Date.now()}.json`),
              JSON.stringify({ ...req, llm: null }),
            )
          }
          return {
            output: {
              intent: r.intent,
              text: r.text,
              property: r.property,
              photos: r.photos,
              lead: r.lead,
              ops: r.ops,
              error: r.error,
              invalid: r.invalid_reason,
              retries: r.retries,
              refs: req.properties.map((p) => `${p.ref}=${p.title}`).join(' | '),
            },
            usage: r.usage,
          }
        },
      ),
    summarizeMemory: (req) =>
      wrap(
        { kind: 'memory', key: req.tenant.id, input: `${req.messages.length} mensajes` },
        () => real.summarizeMemory(req),
        (r) => ({ output: { fallback: r.fallback }, usage: (r as { usage?: unknown }).usage }),
      ),
    understand: (input) =>
      wrap(
        { kind: 'media', key: input.kind, input: input.kind },
        () => real.understand(input),
        (r) => ({ output: { text: r.text }, usage: r.usage }),
      ),
  }
  return { ai, calls }
}
