import type {
  AssistantStep,
  AssistantTrace,
  RealtimeEvent,
  RealtimeEventData,
  RealtimeEventType,
} from '@inmobiliaria/contracts'
import { conversations, messages, mockId, nowIso } from './crm-seed'
import { TENANT_ID } from './crm-seed/core'
import { allItems } from './inbox'
import { pinned } from './inbox-state'

/*
 * tiempo real (`/v1/events` con `sse` de MSW) y trazas del Empleado IA.
 *  - `emitMockEvent` envía un evento a la pestaña (lo usa el chat de prueba para el
 *    «pensando…» con el paso).
 *  - Trazas plegables de ejemplo en algunas respuestas y una «Decidió no responder».
 *  - Con `localStorage['mock:actividad'] = '1'` (capturas y demos): en la primera conversación el
 *    Empleado IA queda «buscando propiedades…» y en la segunda el cliente «escribiendo…».
 */

/*
 * El `sse()` de MSW no llega a entregar los mensajes a través del Service Worker en este entorno
 * (la respuesta queda abierta sin datos), así que en modo mocks `EventSource` de `/v1/events` se
 * reemplaza por uno en memoria (`installMockEventSource`, desde `browser.ts`). Nada de esto existe
 * fuera del modo mocks.
 */
const sources = new Set<MockEventSource>()

class MockEventSource extends EventTarget {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSED = 2
  readonly CONNECTING = 0
  readonly OPEN = 1
  readonly CLOSED = 2
  readyState = 0
  readonly withCredentials = true
  onopen: ((e: Event) => void) | null = null
  onerror: ((e: Event) => void) | null = null
  onmessage: ((e: MessageEvent) => void) | null = null
  constructor(readonly url: string) {
    super()
    setTimeout(() => {
      if (this.readyState === 2) return
      this.readyState = 1
      sources.add(this)
      const open = new Event('open')
      this.dispatchEvent(open)
      this.onopen?.(open)
      this.dispatchEvent(
        new MessageEvent('ready', { data: JSON.stringify({ tenantId: TENANT_ID }) }),
      )
      startDemo()
    }, 50)
  }
  close() {
    this.readyState = 2
    sources.delete(this)
  }
}

/** En modo mocks, `EventSource` de `/v1/events` = el de memoria (el resto, el real). */
export function installMockEventSource() {
  const Real = window.EventSource
  const Patched = function (this: unknown, url: string | URL, init?: EventSourceInit) {
    return String(url).includes('/v1/events')
      ? new MockEventSource(String(url))
      : new Real(url, init)
  } as unknown as typeof EventSource
  Object.assign(Patched, { CONNECTING: 0, OPEN: 1, CLOSED: 2 })
  window.EventSource = Patched
}

export function emitMockEvent<T extends RealtimeEventType>(type: T, data: RealtimeEventData<T>) {
  const event = { id: mockId(), type, tenantId: TENANT_ID, at: nowIso(), data } as RealtimeEvent
  for (const s of sources) {
    s.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(event), lastEventId: event.id }))
  }
}

export const demoOn = () => {
  try {
    return localStorage.getItem('mock:actividad') === '1'
  } catch {
    return false
  }
}

let demo: ReturnType<typeof setInterval> | undefined
function startDemo() {
  if (demo || !demoOn()) return
  // La fijada (arriba en la Bandeja) piensa; la primera de las demás tiene al cliente escribiendo.
  const items = allItems()
  const first = items.find((i) => pinned.has(i.conversationId)) ?? items[0]
  const second = items.find((i) => i !== first)
  const ids = { first: first?.conversationId, second: second?.conversationId }
  const beat = () => {
    if (ids.first) {
      emitMockEvent('conversation.typing', {
        conversationId: ids.first,
        actor: 'assistant',
        state: 'thinking',
        step: 'search_properties',
      })
    }
    if (ids.second) {
      emitMockEvent('conversation.typing', {
        conversationId: ids.second,
        actor: 'customer',
        state: 'composing',
      })
    }
  }
  setTimeout(beat, 300)
  demo = setInterval(beat, 5_000)
}

const trace = (
  outcome: AssistantTrace['outcome'],
  durationMs: number,
  steps: [string, AssistantStep | null, number, string][],
  o: { reasoning?: string; reason?: string } = {},
): AssistantTrace => ({
  id: mockId(),
  outcome,
  reason: o.reason ?? null,
  durationMs,
  steps: steps.map(([tool, step, ms, summary]) => ({ tool, step, ok: true, ms, summary })),
  reasoning: o.reasoning ?? null,
  createdAt: nowIso(),
})

const LONG_REASONING = [
  'El cliente quiere arrendar en Laureles con un presupuesto de hasta $2.800.000 y una habitación. Busco en el catálogo activo con esos filtros antes de proponer algo.',
  'Hay 3 resultados; el apartaestudio amoblado de $2.300.000 + $180.000 de administración es el que mejor encaja (cerca del estadio, dentro del presupuesto). Lo presento con precio y administración y le ofrezco fotos, sin enviarlas todavía: mejor que elija primero.',
  'No confirmo si acepta mascotas: no está en la ficha. Si pregunta, lo consulto con el propietario en vez de suponer.',
  'Mantengo el tono cercano y corto, como en los ejemplos de estilo, y cierro con una pregunta para seguir la conversación.',
].join('\n\n')

/** Trazas de ejemplo: en cada conversación con historial, sobre algunas respuestas conocidas. */
function seedTraces() {
  for (const m of messages) {
    if (m.role !== 'assistant' || m.assistantTrace) continue
    if (m.content.startsWith('Tengo un apartaestudio')) {
      m.assistantTrace = trace(
        'replied',
        6200,
        [
          [
            'buscar_propiedades',
            'search_properties',
            1840,
            'operación: rent · ciudad: Medellín · zona: Laureles · hasta: 2.800.000 · 3 resultados',
          ],
          ['ver_propiedad', 'search_properties', 420, 'ref: AP-1042'],
          [
            'actualizar_lead',
            'save_lead',
            160,
            'operación: rent · zona: Laureles · hasta: 2.800.000',
          ],
        ],
        { reasoning: LONG_REASONING },
      )
    } else if (m.content.startsWith('¡Agendado!')) {
      m.assistantTrace = trace('replied', 4100, [
        ['consultar_disponibilidad', 'check_agenda', 900, 'desde: sábado'],
        ['solicitar_cita', 'book_appointment', 1300, 'hora: sábado 10:00 a. m.'],
      ])
    }
  }
  // La tercera conversación: el último mensaje del cliente lleva «Decidió no responder».
  const target = conversations.filter((c) => c.messageCount > 0 && !c.botPaused)[2]
  const last = messages.filter((m) => m.conversationId === target?.id && m.role === 'user').at(-1)
  if (last && !last.assistantTrace) {
    last.assistantTrace = trace(
      'no_reply',
      2600,
      [['pausar_conversacion', 'escalate', 300, 'motivo: pide hablar con una persona']],
      {
        reason: 'Decidió no responder y pausó la conversación para que la atienda una persona.',
        reasoning:
          'El cliente pide hablar con un asesor para negociar el canon. Eso lo decide una persona: pauso y dejo la nota.',
      },
    )
  }
}
/**
 * Con `localStorage['mock:falla-ia'] = '1'` (capturas y demos), una conversación donde el
 * turno falló (clave de IA vencida): lo último es del cliente y su mensaje lleva la traza «no
 * respondió» → la Bandeja ofrece «Responder con IA».
 */
function seedFailedTurn() {
  try {
    if (localStorage.getItem('mock:falla-ia') !== '1') return
  } catch {
    return
  }
  const c = conversations.find((x) => x.messageCount > 0 && !x.botPaused)
  if (!c) return
  const last = messages.filter((m) => m.conversationId === c.id).at(-1)
  const msg = {
    ...(last ?? {}),
    id: mockId(),
    conversationId: c.id,
    role: 'user',
    content: 'Hola, ¿sigue disponible el apartamento de Laureles?',
    createdAt: nowIso(),
    editedAt: null,
    deletedAt: null,
    hiddenAt: null,
    reactions: [],
    assistantTrace: trace('no_reply', 1800, [], {
      reason: 'No respondió: la IA falló (clave del proveedor vencida). Se escaló a una persona.',
    }),
  } as unknown as (typeof messages)[number]
  messages.push(msg)
}
seedTraces()
seedFailedTurn()
