import type { ProcessLog, TestRun, ToolHealth } from '@inmobiliaria/contracts'
import { delay, type HttpHandler, http } from 'msw'
import { isLargeVolume, LARGE_VOLUME } from '../volume/flag'
import { json, minutesAgo, requireAdmin, v1 } from './shared-b'

/** Monitor de demostración: salud, ~60 registros del pipeline y 8 ejecuciones de pruebas. */

const startedAt = Date.now() - (3 * 86_400 + 5 * 3600) * 1000

const toolHealth = (): ToolHealth => ({
  status: 'ok',
  uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
  pendingCount: 2,
  db: { ok: true, latencyMs: 3 },
  pendingByStatus: { pending: 2, retrying: 0, dead: 0 },
  outbox: { backlog: 0, oldestAt: null, failing: 0 },
  whatsappChannels: { total: 1, byStatus: { connected: 1 } },
  ai: { configured: true, reachable: true },
  tools: [
    {
      tool: 'search_properties',
      totalCalls: 412,
      successCount: 405,
      errorCount: 7,
      avgDurationMs: 284,
      lastError: 'Tiempo de espera agotado consultando la búsqueda flexible',
      lastCalledAt: minutesAgo(3),
    },
    {
      tool: 'get_property_details',
      totalCalls: 268,
      successCount: 268,
      errorCount: 0,
      avgDurationMs: 96,
      lastError: null,
      lastCalledAt: minutesAgo(6),
    },
    {
      tool: 'schedule_appointment',
      totalCalls: 74,
      successCount: 66,
      errorCount: 8,
      avgDurationMs: 512,
      lastError: '409 sin disponibilidad del propietario para la franja solicitada',
      lastCalledAt: minutesAgo(41),
    },
    {
      tool: 'update_lead',
      totalCalls: 351,
      successCount: 349,
      errorCount: 2,
      avgDurationMs: 131,
      lastError: null,
      lastCalledAt: minutesAgo(3),
    },
    {
      tool: 'create_escalation',
      totalCalls: 19,
      successCount: 19,
      errorCount: 0,
      avgDurationMs: 178,
      lastError: null,
      lastCalledAt: minutesAgo(95),
    },
    {
      tool: 'search_documents',
      totalCalls: 57,
      successCount: 44,
      errorCount: 13,
      avgDurationMs: 820,
      lastError: 'Servicio de embeddings no disponible (503)',
      lastCalledAt: minutesAgo(130),
    },
  ],
})

const PHONES = ['+573104567812', '+573159876543', '+573001112233', '+573205554433', '+573186660077']
const NAMES = ['Juliana Pérez', 'Andrés Zapata', 'Mateo Ríos', 'Camila Henao', 'Santiago Vélez']
const MESSAGES = [
  'Hola, ¿tienen apartamentos en arriendo en Laureles?',
  'Quiero agendar una visita para el sábado',
  '¿El apartamento de El Poblado acepta mascotas?',
  'Busco casa en Envigado de máximo 900 millones',
  '¿Cuánto es la administración?',
]
const LEAD_IDS = [
  '9b1d2c3e-4f5a-4b6c-8d7e-0f1a2b3c4d01',
  '9b1d2c3e-4f5a-4b6c-8d7e-0f1a2b3c4d02',
  null,
  '9b1d2c3e-4f5a-4b6c-8d7e-0f1a2b3c4d04',
  '9b1d2c3e-4f5a-4b6c-8d7e-0f1a2b3c4d05',
]

const hex = (n: number) => n.toString(16).padStart(12, '0')

function buildLogs(count: number): ProcessLog[] {
  const logs: ProcessLog[] = []
  let seq = 1
  // `count` mensajes entrantes × ~6 pasos (10 normalmente; cientos con el volumen grande).
  for (let msg = 0; msg < count; msg++) {
    const who = msg % PHONES.length
    const phone = PHONES[who] ?? null
    const msgId = `wamid.HBgMNTczMTA0NTY3ODEyFQIAEhgg${(msg * 7919).toString(16).toUpperCase()}`
    const base = 12 + msg * 23
    const blocked = msg === 6
    const failed = msg === 3
    const steps: [string, string, number, unknown][] = [
      ['received', 'ok', 4, { type: 'text', preview: MESSAGES[who], contact: NAMES[who] }],
      ['dedup_check', 'ok', 2, { duplicate: false }],
      ['tenant_lookup', 'ok', 6, { channel: 'evolution', instance: 'inmobiliaria-demo' }],
      blocked
        ? ['spam_check', 'blocked', 3, { reason: 'Contacto excluido', list: 'excluded_contacts' }]
        : ['spam_check', 'ok', 3, { excluded: false }],
    ]
    if (!blocked) {
      steps.push(
        ['lead_context', 'ok', 38, { leadStatus: 'interested', historyMessages: 8 + msg }],
        ['log_user_msg', 'ok', 11, { conversationId: `c-${msg}` }],
        failed
          ? [
              'agent_done',
              'error',
              15_200,
              {
                error: 'UPSTREAM_ERROR',
                message: 'El modelo no respondió en 15 s',
                retryQueued: true,
              },
            ]
          : [
              'agent_done',
              'ok',
              2100 + msg * 180,
              {
                toolsUsed: ['search_properties', 'update_lead'],
                tokens: { input: 3120 + msg * 40, output: 214 },
                response: 'Claro, tengo 3 opciones en Laureles que te pueden interesar…',
              },
            ],
      )
      if (!failed) {
        steps.push(['send_whatsapp', 'ok', 340, { messageId: `${msgId}-out`, chunks: 2 }])
        if (msg % 3 === 0) steps.push(['send_media', 'ok', 910, { images: 3 }])
      } else {
        steps.push(['error', 'error', 0, { stage: 'agent', willRetryInMinutes: 2 }])
      }
    }
    steps.forEach(([step, status, durationMs, details], i) => {
      logs.push({
        id: `5e6f7a8b-9c0d-4e1f-8a2b-${hex(seq++)}`,
        loggedAt: minutesAgo(base - i * 0.05),
        phone,
        leadId: LEAD_IDS[who] ?? null,
        whatsappMsgId: msgId,
        step,
        status,
        durationMs,
        details,
      })
    })
  }
  return logs.sort((a, b) => b.loggedAt.localeCompare(a.loggedAt))
}

const logs = buildLogs(isLargeVolume() ? LARGE_VOLUME.monitorMessages : 10)

const testRuns: TestRun[] = Array.from({ length: 8 }, (_, i) => {
  const total = 24
  const failed = i === 2 ? 3 : i === 5 ? 1 : 0
  const status = i === 0 ? 'running' : failed > 0 ? 'failed' : 'passed'
  const duration = 182_000 + i * 4100
  return {
    id: `8c9d0e1f-2a3b-4c5d-9e6f-${hex(i + 1)}`,
    startedAt: minutesAgo(i * 360 + 5),
    completedAt: status === 'running' ? null : minutesAgo(i * 360 + 2),
    status,
    triggeredBy: i % 4 === 1 ? 'manual' : 'cron',
    totalTests: total,
    passedTests: status === 'running' ? 11 : total - failed,
    failedTests: status === 'running' ? 0 : failed,
    durationMs: status === 'running' ? null : duration,
    results: null,
  }
})

export const monitorHandlers: HttpHandler[] = [
  http.get(v1('/monitor/tool-health'), async () => {
    await delay(250)
    return requireAdmin() ?? json(toolHealth())
  }),
  http.get(v1('/monitor/process-logs'), async ({ request }) => {
    await delay(300)
    const denied = requireAdmin()
    if (denied) return denied
    const url = new URL(request.url)
    const phone = url.searchParams.get('phone')?.replace(/\D/g, '') ?? ''
    const step = url.searchParams.get('step')
    const status = url.searchParams.get('status')
    const from = url.searchParams.get('from')
    const to = url.searchParams.get('to')
    const items = logs.filter(
      (l) =>
        (!phone || (l.phone ?? '').replace(/\D/g, '').includes(phone)) &&
        (!step || l.step === step) &&
        (!status || l.status === status) &&
        (!from || l.loggedAt >= from) &&
        (!to || l.loggedAt <= to),
    )
    // Igual que la API: los más recientes hasta `limit` (la web pide 200).
    const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit') ?? 200) || 200))
    return json({ items: items.slice(0, limit) })
  }),
  http.get(v1('/monitor/test-runs'), async () => {
    await delay(250)
    return requireAdmin() ?? json({ items: testRuns })
  }),
]
