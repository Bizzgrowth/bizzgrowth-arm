import { timingSafeEqual } from 'node:crypto'
import { fail, WHATSAPP_PROVIDERS, type WhatsappProvider } from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import type { AppDeps, AppEnv } from '../../context'
import { type MetaInbound, parseMetaMessagingWebhook } from '../../integrations/meta-messaging'
import { JOB_NAMES } from '../../integrations/runtime'
import {
  EVOLUTION_SECRET_HEADER,
  evolutionReceptionEvidence,
  type ParsedWebhook,
  parseEvolutionWebhook,
  parseMetaWebhook,
  parseTwilioWebhook,
  verifyMetaSignature,
  verifyTwilioSignature,
} from '../../integrations/whatsapp'
import { copilotReactions } from '../copilot/reaction'
import { handleQrCalls } from '../copilot-voice/qr-calls'
import { applyPresence } from '../inbox-messages/presence'
import { applyMessageUpdates } from '../inbox-messages/updates'
import { serializeInbound } from '../messaging/pipeline'
import {
  applyChannelEvent,
  type ChannelRow,
  channelForAccount,
  channelForWebhook,
  decryptCredentials,
  metaAppSecretFor,
  secretMatches,
  webhookUrlFor,
} from '../whatsapp/channels'
import { bindIfConnected } from '../whatsapp/numbers/bind'
import {
  applyMetaStatusChanges,
  evolutionApikeyOk,
  routeDeliversMessages,
} from '../whatsapp/numbers/webhook'
import { recordInboundEvidence } from '../whatsapp/reception/evidence'
import { mountSharedWhatsappMeta } from './whatsapp-shared'

const META_PLATFORMS = ['instagram', 'messenger'] as const

/*
 * `/webhooks/whatsapp/:provider/:channelId` — entrada de los tres proveedores.
 *  - Verificación SIEMPRE antes de leer datos:
 *      Evolution: cabecera `x-webhook-secret` (secreto por canal, se compara su hash) Y `apikey`
 *                 = token propio de la instancia (SEC-40; obligatoria salvo la gracia de
 *                 las vías anteriores, ver numbers/webhook.ts).
 *      Meta:      `X-Hub-Signature-256` con el secreto de la app (canal o META_APP_SECRET);
 *                 GET de verificación con `hub.verify_token` del canal.
 *      Twilio:    `X-Twilio-Signature` sobre la URL pública del webhook + parámetros.
 *  - Responde 200 rápido: cada mensaje se encola (`whatsapp-inbound`); los eventos de estado
 *    de Evolution actualizan el canal (la API es la única dueña de ese estado).
 */

function constantEq(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

export function webhookRoutes(deps: AppDeps) {
  const r = new Hono<AppEnv>()
  const unauthorized = () => fail('UNAUTHORIZED', 'Firma o token del webhook inválido')

  const load = async (provider: string, channelId: string): Promise<ChannelRow | null> => {
    if (!WHATSAPP_PROVIDERS.includes(provider as WhatsappProvider)) return null
    return channelForWebhook(deps, provider as WhatsappProvider, channelId)
  }

  // Verificación del webhook de Meta (suscripción desde el panel de la app).
  r.get('/whatsapp/meta/:channelId', async (c) => {
    const row = await load('meta', c.req.param('channelId'))
    const mode = c.req.query('hub.mode')
    const token = c.req.query('hub.verify_token')
    const challenge = c.req.query('hub.challenge') ?? ''
    if (!row || mode !== 'subscribe' || !secretMatches(token, row.webhookSecretHash)) {
      return c.json(fail('FORBIDDEN', 'Token de verificación inválido'), 403)
    }
    return c.text(challenge, 200)
  })

  r.post('/whatsapp/:provider/:channelId', async (c) => {
    const provider = c.req.param('provider')
    const row = await load(provider, c.req.param('channelId'))
    if (!row) return c.json(fail('NOT_FOUND', 'Canal no encontrado'), 404)
    const raw = await c.req.text()
    const creds = decryptCredentials(deps, row) ?? {}
    let parsed: ParsedWebhook

    if (provider === 'evolution') {
      // SEC-40: secreto por vía Y token propio de la instancia (`apikey`), los dos obligatorios.
      if (
        !secretMatches(c.req.header(EVOLUTION_SECRET_HEADER), row.webhookSecretHash) ||
        !(await evolutionApikeyOk(deps, row, c.req.header('apikey')))
      ) {
        return c.json(unauthorized(), 401)
      }
      let body: unknown
      try {
        body = JSON.parse(raw)
      } catch {
        return c.json(fail('BAD_REQUEST', 'JSON inválido'), 400)
      }
      parsed = parseEvolutionWebhook(body)
      // lo que prueba que la sesión RECIBE (la vigilancia detecta la sesión «zombi»).
      if (evolutionReceptionEvidence(body, parsed)) {
        await recordInboundEvidence(deps, row, deps.integrations.clock.now())
      }
    } else if (provider === 'meta') {
      const secret =
        (typeof creds.appSecret === 'string' ? creds.appSecret : null) ?? deps.env.META_APP_SECRET
      if (!secret || !verifyMetaSignature(raw, c.req.header('x-hub-signature-256'), secret)) {
        return c.json(unauthorized(), 401)
      }
      let body: unknown
      try {
        body = JSON.parse(raw)
      } catch {
        return c.json(fail('BAD_REQUEST', 'JSON inválido'), 400)
      }
      // SEC-13: solo los cambios del número de ESTE canal, evaluados uno a uno (un lote firmado
      // con el secreto común de la app puede mezclar números de varios tenants).
      const phoneNumberId =
        row.externalId ?? (typeof creds.phoneNumberId === 'string' ? creds.phoneNumberId : null)
      const meta = parseMetaWebhook(body, { phoneNumberId })
      if (meta.rejectedChanges) {
        c.var.log.warn(
          { channelId: row.id, rejected: meta.rejectedChanges },
          'webhook de Meta con cambios de otro número: descartados',
        )
      }
      // estado de plantillas y calidad del número (no son mensajes).
      await applyMetaStatusChanges(deps, row, body)
      parsed = meta
    } else {
      const params: Record<string, string> = {}
      for (const [k, v] of new URLSearchParams(raw)) params[k] = v
      const token =
        (typeof creds.authToken === 'string' ? creds.authToken : null) ?? deps.env.TWILIO_AUTH_TOKEN
      const url = webhookUrlFor(deps.env, 'twilio', row.id)
      if (
        !token ||
        !verifyTwilioSignature(token, c.req.header('x-twilio-signature'), url, params)
      ) {
        return c.json(unauthorized(), 401)
      }
      parsed = parseTwilioWebhook(params)
    }

    for (const ev of parsed.events) {
      try {
        if (ev.kind === 'connection') {
          const updated = await applyChannelEvent(deps, row.id, {
            status: ev.status,
            phoneNumber: ev.phoneNumber ?? null,
            ...(ev.status === 'connected' ? { qrCode: null } : {}),
          })
          // el QR escaneado revela el número → bandeja (unión, rechazo o reconexión).
          await bindIfConnected(deps, updated)
        } else {
          await applyChannelEvent(deps, row.id, { status: 'connecting', qrCode: ev.qrCode })
        }
      } catch (err) {
        c.var.log.warn({ err, channelId: row.id }, 'no se pudo aplicar el evento del canal')
      }
    }
    const deliver = routeDeliversMessages(row) ? parsed.messages : []
    // reacciones en un chat del copiloto (👍/👎 sobre su resumen) → su cola, no la Bandeja.
    const reacted =
      parsed.reactions?.length && routeDeliversMessages(row)
        ? await copilotReactions(
            deps,
            { tenantId: row.tenantId, channelId: row.id },
            parsed.reactions,
          )
        : []
    const toCopilot = new Set(reacted.map((m) => m.reaction?.mid))
    const updates = parsed.updates?.filter((u) => u.kind !== 'reaction' || !toCopilot.has(u.id))
    // entrega/lectura, ediciones, borrados y reacciones sobre mensajes ya guardados.
    if (updates?.length && routeDeliversMessages(row)) {
      await applyMessageUpdates(deps, row.tenantId, updates)
    }
    // llamadas a la línea por QR (no se pueden contestar): aviso a una persona del equipo.
    if (parsed.calls?.length && routeDeliversMessages(row)) {
      await handleQrCalls(deps, row, parsed.calls).catch((err: unknown) =>
        c.var.log.warn({ err, channelId: row.id }, 'no se pudo atender la llamada a la línea'),
      )
    }
    // «escribiendo…» del cliente (solo tiempo real; no se guarda nada).
    if (parsed.presence?.length && routeDeliversMessages(row)) {
      await applyPresence(deps, row.tenantId, parsed.presence)
    }
    for (const m of [
      ...deliver.map((d) => ({ ...d, tenantId: row.tenantId, channelId: row.id })),
      ...reacted,
    ]) {
      await deps.integrations.queue.send(JOB_NAMES.inbound, { ...serializeInbound(m) })
    }
    if (provider === 'twilio') {
      // Twilio espera TwiML o vacío; un <Response/> vacío evita respuestas automáticas.
      return c.body('<Response></Response>', 200, { 'Content-Type': 'text/xml' })
    }
    return c.json({ success: true, data: { received: deliver.length } })
  })

  mountSharedWhatsappMeta(r, deps)

  // -------------------------------------------------------------------------
  // Instagram Direct y Messenger (plataforma de mensajería de Meta)
  // -------------------------------------------------------------------------

  const enqueueMeta = async (row: ChannelRow, items: MetaInbound[]) => {
    for (const m of items) {
      const job = serializeInbound({ ...m, tenantId: row.tenantId, channelId: row.id })
      await deps.integrations.queue.send(JOB_NAMES.inbound, { ...job })
    }
    return items.length
  }

  const parseJson = (raw: string): unknown => {
    try {
      return JSON.parse(raw)
    } catch {
      return undefined
    }
  }

  for (const platform of META_PLATFORMS) {
    // Verificación de la suscripción: URL de ESE canal (app propia del tenant).
    r.get(`/${platform}/:channelId`, async (c) => {
      const row = await channelForWebhook(deps, platform, c.req.param('channelId'))
      const token = c.req.query('hub.verify_token')
      if (
        !row ||
        c.req.query('hub.mode') !== 'subscribe' ||
        !secretMatches(token, row.webhookSecretHash)
      ) {
        return c.json(fail('FORBIDDEN', 'Token de verificación inválido'), 403)
      }
      return c.text(c.req.query('hub.challenge') ?? '', 200)
    })

    // Verificación de la URL compartida (app de la plataforma, META_WEBHOOK_VERIFY_TOKEN).
    r.get(`/${platform}`, (c) => {
      const expected = deps.env.META_WEBHOOK_VERIFY_TOKEN
      const token = c.req.query('hub.verify_token') ?? ''
      if (!expected || c.req.query('hub.mode') !== 'subscribe' || !constantEq(token, expected)) {
        return c.json(fail('FORBIDDEN', 'Token de verificación inválido'), 403)
      }
      return c.text(c.req.query('hub.challenge') ?? '', 200)
    })

    // Eventos de la app propia del tenant: firma con el secreto de SU app; solo su cuenta.
    r.post(`/${platform}/:channelId`, async (c) => {
      const row = await channelForWebhook(deps, platform, c.req.param('channelId'))
      if (!row) return c.json(fail('NOT_FOUND', 'Canal no encontrado'), 404)
      const raw = await c.req.text()
      const secret = metaAppSecretFor(deps.env, platform, decryptCredentials(deps, row))
      if (!secret || !verifyMetaSignature(raw, c.req.header('x-hub-signature-256'), secret)) {
        return c.json(unauthorized(), 401)
      }
      const body = parseJson(raw)
      if (body === undefined) return c.json(fail('BAD_REQUEST', 'JSON inválido'), 400)
      const parsed = parseMetaMessagingWebhook(body, platform)
      // Solo los eventos de la cuenta/página de ESTE canal (nunca los de otra cuenta de la app).
      const items = row.externalId ? (parsed.byAccount.get(row.externalId) ?? []) : []
      const received = await enqueueMeta(row, items)
      return c.json({ success: true, data: { received } })
    })

    // Eventos de la app de la plataforma: una URL para todas las cuentas; se enruta por `entry.id`.
    r.post(`/${platform}`, async (c) => {
      const raw = await c.req.text()
      const secret =
        platform === 'instagram'
          ? (deps.env.INSTAGRAM_APP_SECRET ?? deps.env.META_APP_SECRET)
          : deps.env.META_APP_SECRET
      if (
        !deps.env.META_WEBHOOK_VERIFY_TOKEN ||
        !secret ||
        !verifyMetaSignature(raw, c.req.header('x-hub-signature-256'), secret)
      ) {
        return c.json(unauthorized(), 401)
      }
      const body = parseJson(raw)
      if (body === undefined) return c.json(fail('BAD_REQUEST', 'JSON inválido'), 400)
      const parsed = parseMetaMessagingWebhook(body, platform)
      let received = 0
      for (const [account, items] of parsed.byAccount) {
        const row = await channelForAccount(deps, platform, account)
        // Cuenta desconocida (desconectada o de otro entorno): se ignora sin error (Meta reintenta).
        if (!row) continue
        received += await enqueueMeta(row, items)
      }
      return c.json({ success: true, data: { received } })
    })
  }

  return r
}
