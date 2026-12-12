import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { OptionsMessage } from '@inmobiliaria/contracts'
import pino from 'pino'
import { urls as urlsDelTrabajador } from '../../tests/support/db/helpers'

import { createApp } from '../app'
import { createDeps } from '../bootstrap'
import type { Constants } from '../config/constants'
import { createSqlClient } from '../db/client'
import { jobHandlers } from '../jobs'
import { loadTestEnv } from '../test-env'
import type {
  AgentRunRequest,
  AgentRunResult,
  AiClient,
  MediaInput,
  SummarizeMemoryRequest,
  SummarizeMemoryResult,
} from './ai/client'
import { createMemoryTransport } from './email'
import type { HttpFetch } from './http'
import { createMemoryQueue, type JobName } from './runtime'
import { createLocalStorage } from './storage/local'
import {
  type ConnectState,
  type GroupParticipant,
  type OutboundMedia,
  ProviderError,
  type SendOptions,
  type TemplateMessage,
  type WhatsAppProvider,
} from './whatsapp'

/*
 * Dobles de prueba de las integraciones (SOLO pruebas): HTTP simulado, proveedor de WhatsApp
 * falso que registra envíos, cliente de IA falso, reloj controlable y app completa contra la
 * base de prueba con todo eso inyectado (cola en memoria que la prueba ejecuta a mano).
 */

// ---------------------------------------------------------------------------
// HTTP simulado
// ---------------------------------------------------------------------------

export interface RecordedRequest {
  url: string
  method: string
  headers: Record<string, string>
  body: string
  json: unknown
}

export type FakeRoute = (req: RecordedRequest) => Response | Promise<Response> | null

export function fakeFetch(...routes: FakeRoute[]) {
  const calls: RecordedRequest[] = []
  const fn: HttpFetch = async (input, init) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const headers: Record<string, string> = {}
    new Headers(init?.headers).forEach((v, k) => {
      headers[k] = v
    })
    let body = ''
    if (typeof init?.body === 'string') body = init.body
    else if (init?.body instanceof FormData) body = '[form-data]'
    let json: unknown = null
    try {
      json = body ? JSON.parse(body) : null
    } catch {
      json = null
    }
    const req = { url, method: init?.method ?? 'GET', headers, body, json }
    calls.push(req)
    for (const route of routes) {
      const res = await route(req)
      if (res) return res
    }
    return new Response(JSON.stringify({ error: 'sin ruta simulada' }), { status: 404 })
  }
  return { fetch: fn, calls }
}

export const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

// ---------------------------------------------------------------------------
// Proveedor de WhatsApp falso
// ---------------------------------------------------------------------------

export interface SentItem {
  kind:
    | 'text'
    | 'media'
    | 'template'
    | 'group'
    | 'presence'
    | 'react'
    | 'edit'
    | 'delete'
    | 'read'
    | 'watch'
    | 'options'
  to: string
  text?: string
  media?: OutboundMedia
  template?: TemplateMessage
  /** mensaje sobre el que se actúa, emoji y opciones del envío (cita). */
  target?: string
  emoji?: string | null
  opts?: SendOptions
  /** estado del indicador «escribiendo…» (`composing` / `paused`). */
  state?: 'composing' | 'paused'
  /** mensaje con opciones (solo la vía `meta` del falso lo admite, como la real). */
  options?: OptionsMessage
}

export function fakeProvider(kind: WhatsAppProvider['kind'] = 'evolution') {
  const sent: SentItem[] = []
  const state = {
    failTexts: 0,
    permanentFail: false,
    counter: 0,
    /** números (dígitos) sin WhatsApp para `checkNumbers` / plantillas de Meta. */
    noWhatsapp: new Set<string>(),
    /** bloqueos aplicados en el "proveedor" (dígitos → bloqueado). */
    blocked: new Map<string, boolean>(),
    /** el proveedor no responde al comprobar/bloquear. */
    contactsDown: false,
    /** Nombre de perfil que entrega `contactProfile` (null = WhatsApp no lo da, cuentas personales). */
    profileName: 'Perfil de prueba' as string | null,
    /** @usuario que entrega `contactProfile` (Evolution propio); null = no lo da. */
    profileUsername: null as string | null,
    /** foto de perfil que entrega `contactProfile` (null = sin foto o privada). */
    pictureUrl: null as string | null,
    /** a quién se le pidió el perfil (teléfono o `+lid…`). */
    profileLookups: [] as string[],
    /** reinicios de la sesión pedidos (`restart`) y si el proveedor los rechaza. */
    restarts: 0,
    restartFails: false,
    /** participantes por grupo que entrega `groupParticipants` (y cuántas veces se pidieron). */
    groupParticipants: new Map<string, GroupParticipant[]>(),
    participantLookups: 0,
    /** la vía rechaza los próximos N mensajes con opciones (respaldo: menú numerado). */
    failOptions: 0,
  }
  const id = () => `wamid-${++state.counter}`
  const connect: ConnectState = {
    status: 'connected',
    qrCode: null,
    pairingCode: null,
    phoneNumber: '+573000000000',
  }
  const provider: WhatsAppProvider = {
    kind,
    capabilities: {
      groups: kind === 'evolution',
      templates: kind !== 'evolution',
      presence: true,
      qr: kind === 'evolution',
    },
    async sendText(to, text, opts) {
      if (state.permanentFail) throw new ProviderError('upstream', 'caído', 503)
      if (state.failTexts > 0) {
        state.failTexts--
        throw new ProviderError('upstream', 'falla simulada', 503)
      }
      sent.push({ kind: 'text', to, text, ...(opts ? { opts } : {}) })
      return { messageId: id() }
    },
    async sendMedia(to, media, opts) {
      sent.push({ kind: 'media', to, media, ...(opts ? { opts } : {}) })
      return { messageId: id() }
    },
    // botones/lista solo por la API oficial (Meta); el resto recibe el menú numerado.
    ...(kind === 'meta'
      ? {
          async sendOptions(to: string, options: OptionsMessage, opts?: SendOptions) {
            if (state.permanentFail) throw new ProviderError('upstream', 'caído', 503)
            if (state.failOptions > 0) {
              state.failOptions--
              throw new ProviderError(
                'upstream',
                'Meta 400 (#131009): Parameter value is not valid',
                400,
              )
            }
            sent.push({ kind: 'options', to, options, ...(opts ? { opts } : {}) })
            return { messageId: id() }
          },
        }
      : {}),
    // acciones sobre mensajes (las que la vía no permite las frena antes la API).
    async react(to, target, emoji) {
      sent.push({ kind: 'react', to, target: target.id, emoji })
    },
    async editMessage(to, target, text) {
      sent.push({ kind: 'edit', to, target: target.id, text })
    },
    async deleteForEveryone(to, target) {
      sent.push({ kind: 'delete', to, target: target.id })
    },
    async markRead(to, target) {
      sent.push({ kind: 'read', to, target: target.id })
    },
    async watchPresence(to) {
      if (kind === 'evolution') sent.push({ kind: 'watch', to })
    },
    async sendTemplate(to, template) {
      if (state.permanentFail) throw new ProviderError('upstream', 'caído', 503)
      if (state.noWhatsapp.has(to.replace(/\D/g, ''))) {
        throw new ProviderError('upstream', 'Meta 400 (#131026): Message undeliverable', 400)
      }
      sent.push({ kind: 'template', to, template })
      return { messageId: id() }
    },
    async sendPresence(to, opts) {
      sent.push({ kind: 'presence', to, state: opts?.state ?? 'composing' })
    },
    async sendToGroup(to, text) {
      if (kind !== 'evolution') throw new ProviderError('unsupported', 'sin grupos')
      sent.push({ kind: 'group', to, text })
      return { messageId: id() }
    },
    async listGroups() {
      if (kind !== 'evolution') throw new ProviderError('unsupported', 'sin grupos')
      return [{ id: '120363000000000001@g.us', name: 'Equipo de prueba' }]
    },
    async downloadMedia(ref) {
      return {
        data: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]),
        mimeType: ref.mimeType ?? 'image/jpeg',
      }
    },
    async checkNumbers(numbers) {
      if (state.contactsDown) throw new ProviderError('upstream', 'caído', 503)
      return numbers.map((n) => {
        const d = n.replace(/\D/g, '')
        const exists = !state.noWhatsapp.has(d)
        return { number: d, exists, jid: exists ? `${d}@s.whatsapp.net` : null, name: null }
      })
    },
    async contactProfile(to) {
      if (state.contactsDown) throw new ProviderError('upstream', 'caído', 503)
      state.profileLookups.push(to)
      return {
        name: state.profileName,
        username: state.profileUsername,
        about: 'Disponible',
        pictureUrl: state.pictureUrl,
        isBusiness: false,
        description: null,
        email: null,
        website: null,
        ...(to.includes('999') ? { isBusiness: true, description: 'Empresa de prueba' } : {}),
      }
    },
    async groupParticipants(groupJid) {
      if (state.contactsDown) throw new ProviderError('upstream', 'caído', 503)
      state.participantLookups++
      return state.groupParticipants.get(groupJid) ?? []
    },
    async setBlocked(to, blocked) {
      if (state.contactsDown) throw new ProviderError('upstream', 'caído', 503)
      state.blocked.set(to.replace(/\D/g, ''), blocked)
    },
    connect: async () => connect,
    status: async () => connect,
    async disconnect() {},
    async restart() {
      state.restarts++
      if (state.restartFails) throw new ProviderError('upstream', 'reinicio rechazado', 500)
    },
    async remove() {},
  }
  return {
    provider,
    sent,
    state,
    texts: () => sent.filter((s) => s.kind === 'text').map((s) => s.text ?? ''),
    clear: () => sent.splice(0, sent.length),
  }
}

// ---------------------------------------------------------------------------
// IA falsa
// ---------------------------------------------------------------------------

export function fakeAi(
  /** puede ser asíncrona (p. ej. el cliente escribe otra vez mientras la IA «piensa»). */
  reply?: (
    req: AgentRunRequest,
  ) => Partial<AgentRunResult> | Error | Promise<Partial<AgentRunResult> | Error>,
  summarize?: (req: SummarizeMemoryRequest) => Partial<SummarizeMemoryResult> | Error,
  /** texto que «entiende» de un adjunto (o el error del proveedor); null = el de siempre. */
  understand?: (input: MediaInput) => string | Error | null,
) {
  const runs: AgentRunRequest[] = []
  const media: MediaInput[] = []
  const summaries: SummarizeMemoryRequest[] = []
  const state = { configured: true }
  const ai: AiClient = {
    get configured() {
      return state.configured
    },
    async health() {
      return { status: 'ok', ai_configured: state.configured, fake_mode: true, integrations: {} }
    },
    async runAgent(req) {
      runs.push(req)
      const r = reply ? await reply(req) : {}
      if (r instanceof Error) throw r
      return {
        reply_text: `Respuesta a: ${req.inbound.text}`,
        media: [],
        actions_performed: [],
        escalated: false,
        context_update: null,
        usage: { tokens_in: 10, tokens_out: 5, model: 'fake' },
        skipped_reason: null,
        fallback: false,
        ...r,
      }
    },
    async summarizeMemory(req) {
      summaries.push(req)
      const r = summarize ? summarize(req) : {}
      if (r instanceof Error) throw r
      return {
        summary: [req.previous_summary, ...req.messages.map((m) => `${m.role}: ${m.content}`)]
          .filter(Boolean)
          .join('\n'),
        profile: req.profile,
        fallback: false,
        ...r,
      }
    },
    async understand(input) {
      media.push(input)
      const r = understand ? understand(input) : null
      if (r instanceof Error) throw r
      const text =
        r ??
        (input.kind === 'audio'
          ? 'audio transcrito'
          : input.kind === 'image'
            ? 'una sala amplia'
            : 'resumen del documento')
      return {
        text,
        usage: { provider: 'gemini', model: 'fake-media', tokens_in: 100, tokens_out: 20 },
      }
    },
    embeddings: async (texts) =>
      texts.map((_, i) => Array.from({ length: 1536 }, (_v, j) => (j === i % 1536 ? 1 : 0))),
    chunk: async (text) => text.match(/[\s\S]{1,200}/g) ?? [],
    extractProperty: async (text) => ({ title: text.slice(0, 40), property_type: 'apartment' }),
  }
  return { ai, runs, summaries, media, state }
}

// ---------------------------------------------------------------------------
// Reloj
// ---------------------------------------------------------------------------

export function testClock(start = new Date()) {
  let current = start.getTime()
  return {
    now: () => new Date(current),
    set: (d: Date) => {
      current = d.getTime()
    },
    advance: (ms: number) => {
      current += ms
    },
  }
}

// ---------------------------------------------------------------------------
// App completa con integraciones simuladas
// ---------------------------------------------------------------------------

export async function buildTestApp(
  opts: {
    env?: Record<string, string>
    /** Constantes de config/constants.ts que la prueba cambia. */
    constants?: Partial<Constants>
    provider?: ReturnType<typeof fakeProvider>
    ai?: ReturnType<typeof fakeAi>
    fetch?: HttpFetch
    clock?: ReturnType<typeof testClock>
    realProviders?: boolean
  } = {},
) {
  const urls = urlsDelTrabajador()
  const storageRoot = await mkdtemp(path.join(tmpdir(), 'inmo-integ-test-'))
  const mail = createMemoryTransport()
  const provider = opts.provider ?? fakeProvider()
  const ai = opts.ai ?? fakeAi()
  const clock = opts.clock ?? testClock()
  const queue = createMemoryQueue({ autoRun: false })
  const config = loadTestEnv(
    {
      DATABASE_URL: urls.app,
      DATABASE_ADMIN_URL: urls.admin,
      RATE_LIMIT_ENABLED: 'false',
      API_SERVICE_KEY: 's'.repeat(40),
      ...opts.env,
    },
    opts.constants,
  )
  const { deps, close } = createDeps(config, pino({ level: 'silent' }), {
    emailTransport: mail.transport,
    storage: createLocalStorage({ root: storageRoot, publicUrl: '/media' }),
    pool: { app: 5, admin: 4 },
    integrations: {
      ...(opts.realProviders ? {} : { providers: () => provider.provider }),
      ai: ai.ai,
      clock,
      queue,
      sleep: async () => {},
      ...(opts.fetch ? { fetch: opts.fetch } : {}),
    },
  })
  for (const [name, h] of Object.entries(jobHandlers(deps))) queue.register(name as JobName, h)
  const app = createApp(deps)
  const su = createSqlClient(urls.superuser, { max: 1 })
  const admin = createSqlClient(urls.admin, { max: 2 })
  return {
    app,
    deps,
    queue,
    provider,
    ai,
    clock,
    outbox: mail.outbox,
    su,
    admin,
    async close() {
      await close()
      await Promise.all([su.end({ timeout: 5 }), admin.end({ timeout: 5 })])
      await rm(storageRoot, { recursive: true, force: true })
    },
  }
}

export type TestApp = Awaited<ReturnType<typeof buildTestApp>>

/**
 * Marca como conectada la vía activa del número predeterminado del tenant (el
 * predeterminado es del NÚMERO) para usar el proveedor falso.
 */
export async function connectDefaultChannel(
  t: TestApp,
  tenantId: string,
  provider: 'evolution' | 'meta' | 'twilio' = 'evolution',
) {
  const [row] = await t.admin<{ id: string }[]>`
    update public.whatsapp_channels set status = 'connected', provider = ${provider},
      external_id = ${`inst-${tenantId.slice(0, 8)}`}
    where id = (
      select n.active_channel_id from public.whatsapp_numbers n
      where n.tenant_id = ${tenantId} and n.is_default and n.archived_at is null
    ) returning id`
  if (!row) throw new Error('sin canal predeterminado')
  return row.id
}
