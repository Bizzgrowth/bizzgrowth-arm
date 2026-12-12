import { type HttpFetch, readBody, request } from '../http'
import { evolutionCalls, setEvolutionCallRejection } from './evolution-calls'
import { evolutionContactOps } from './evolution-contacts'
import { evolutionSenderIdentity } from './evolution-identity'
import { declaredSize, fetchEvolutionMedia } from './evolution-media'
import {
  enrichEvolutionMessage,
  evolutionMessageActions,
  evolutionPresence,
  evolutionUpdates,
  quotedOf,
  reactionMessage,
  upsertAsUpdate,
} from './evolution-messages'
import { senderKey } from './identity'
import { digits, evolutionAddress, phoneFromJid } from './phone'
import {
  type ChannelEvent,
  type ConnectState,
  type InboundType,
  type MediaRef,
  type OutboundMedia,
  type ParsedWebhook,
  ProviderError,
  type SendResult,
  type TemplateMessage,
  type WhatsAppProvider,
} from './types'

/*
 * Evolution API v2.3.x (WhatsApp por QR, una instancia por canal).
 * Endpoints usados: /instance/create, /instance/connect, /instance/connectionState,
 * /instance/fetchInstances, /instance/restart, /instance/logout, /instance/delete, /webhook/set,
 * /message/sendText, /message/sendMedia, /chat/sendPresence, /chat/getBase64FromMediaMessage.
 * Autenticación: cabecera `apikey`.
 *
 * SEC-40: cada vía tiene su TOKEN DE INSTANCIA (aleatorio, cifrado en las credenciales).
 *  - Instancia creada por nosotros (`/instance/create` con `token`): todas sus operaciones usan
 *    ese token; la clave GLOBAL solo crea/borra instancias y lista (`fetchInstances`).
 *  - Instancia que ya existía (creada antes de SEC-40): Evolution no permite cambiarle el token;
 *    sus operaciones siguen con la clave global (`opsWithInstanceToken = false`).
 *  - El webhook SIEMPRE lleva `apikey: <token de instancia>` + `x-webhook-secret` (secreto por
 *    vía): la clave global ya no viaja en ningún webhook y la API exige las dos cabeceras.
 * Webhook: se configura en /instance/create; /webhook/set solo si la instancia ya existía.
 */

// estados, ediciones y borrados (evolution-messages.ts). Una vía ya conectada los recibe al
// reconectar o al reconfigurar el webhook (`/webhook/set` en `connect`).
export const EVOLUTION_WEBHOOK_EVENTS = [
  'MESSAGES_UPSERT',
  'MESSAGES_UPDATE',
  'MESSAGES_DELETE',
  'MESSAGES_EDITED',
  'SEND_MESSAGE',
  // «escribiendo…» del cliente (llega de los contactos suscritos con `watchPresence`).
  'PRESENCE_UPDATE',
  'CONNECTION_UPDATE',
  'QRCODE_UPDATED',
  'CALL', // llamadas a la línea (se rechazan; evolution-calls.ts)
]
export const EVOLUTION_SECRET_HEADER = 'x-webhook-secret'

export interface EvolutionConfig {
  apiUrl: string
  /** Clave GLOBAL del servidor de Evolution (crear/borrar instancias). */
  apiKey: string
  instanceName: string
  /** SEC-40: token propio de la instancia (operaciones y cabecera `apikey` del webhook). */
  instanceToken?: string
  /** La instancia se creó con `instanceToken` (si no, sus operaciones usan la clave global). */
  opsWithInstanceToken?: boolean
  /** URL del webhook de este canal y su secreto (solo para `connect`). */
  webhookUrl?: string
  webhookSecret?: string
  /** Carga un archivo por URL (storage propio o descarga) para enviarlo en base64. */
  loadMedia?: (url: string) => Promise<{ data: Uint8Array; mimeType: string } | null>
}

type Json = Record<string, unknown>

const asObj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {})
const asStr = (v: unknown): string => (typeof v === 'string' ? v : '')

export function createEvolutionProvider(
  cfg: EvolutionConfig,
  fetchFn: HttpFetch,
): WhatsAppProvider {
  const base = cfg.apiUrl.replace(/\/+$/, '')
  const inst = encodeURIComponent(cfg.instanceName)
  const opsKey = () =>
    cfg.instanceToken && cfg.opsWithInstanceToken ? cfg.instanceToken : cfg.apiKey
  // `global`: crear/borrar/listar instancias (clave del servidor); el resto, la de la instancia.
  const GLOBAL_PATHS = /^\/instance\/(create|delete|fetchInstances)/

  async function call<T = Json>(method: string, path: string, json?: unknown): Promise<T> {
    let res: Response
    try {
      res = await request(fetchFn, 'Evolution API', `${base}${path}`, {
        method,
        headers: { apikey: GLOBAL_PATHS.test(path) ? cfg.apiKey : opsKey() },
        json,
        timeoutMs: 30_000,
      })
    } catch (err) {
      throw new ProviderError('upstream', err instanceof Error ? err.message : String(err), 0)
    }
    const body = await readBody(res)
    if (!res.ok) {
      const detail = typeof body === 'string' ? body : JSON.stringify(body ?? '')
      const code = res.status === 401 ? 'invalid_credentials' : 'upstream'
      throw new ProviderError(
        code,
        `Evolution API ${res.status}: ${detail.slice(0, 300)}`,
        res.status,
      )
    }
    return body as T
  }

  const messageId = (body: unknown): SendResult => ({
    messageId: asStr(asObj(asObj(body).key).id) || null,
  })

  const webhookConfig = () => ({
    enabled: true,
    url: cfg.webhookUrl,
    byEvents: false,
    base64: false,
    headers: {
      apikey: cfg.instanceToken ?? cfg.apiKey,
      [EVOLUTION_SECRET_HEADER]: cfg.webhookSecret ?? '',
    },
    events: EVOLUTION_WEBHOOK_EVENTS,
  })

  async function state(): Promise<ConnectState> {
    const body = await call<Json>('GET', `/instance/connectionState/${inst}`)
    const s = asStr(asObj(body.instance).state) || asStr(body.state)
    const status = s === 'open' ? 'connected' : s === 'connecting' ? 'connecting' : 'disconnected'
    let phoneNumber: string | null = null
    if (status === 'connected') {
      try {
        const list = await call<unknown>('GET', `/instance/fetchInstances?instanceName=${inst}`)
        const first = asObj(Array.isArray(list) ? list[0] : list)
        const jid = asStr(first.ownerJid) || asStr(asObj(first.instance).owner)
        phoneNumber = jid ? phoneFromJid(jid) : null
      } catch {
        phoneNumber = null
      }
    }
    return { status, qrCode: null, pairingCode: null, phoneNumber, externalId: cfg.instanceName }
  }

  const qrFrom = (body: Json): { qrCode: string | null; pairingCode: string | null } => {
    const qr = asObj(body.qrcode ?? body)
    const b64 = asStr(qr.base64)
    return {
      qrCode: b64 ? (b64.startsWith('data:') ? b64 : `data:image/png;base64,${b64}`) : null,
      pairingCode: asStr(qr.pairingCode) || null,
    }
  }

  return {
    kind: 'evolution',
    capabilities: { groups: true, templates: false, presence: true, qr: true },
    // comprobar números, perfil del contacto y bloqueo (`evolution-contacts.ts`).
    ...evolutionContactOps(call, inst),

    async sendText(to, text, opts) {
      const body = await call('POST', `/message/sendText/${inst}`, {
        number: evolutionAddress(to),
        text,
        delay: 1200,
        ...(opts?.linkPreview === false ? { linkPreview: false } : {}),
        ...quotedOf(to, opts?.replyTo),
      })
      return messageId(body)
    },

    async sendMedia(to, media: OutboundMedia, opts) {
      let payload: string = media.url
      let mimetype = media.mimeType
      if (cfg.loadMedia) {
        // SEC-06: si la URL no es del tenant (o externa segura) NO se le pasa a Evolution para
        // que la descargue él: se rechaza el envío (Evolution vive en la red interna).
        const loaded = await cfg.loadMedia(media.url)
        if (!loaded) throw new ProviderError('unsupported', 'Multimedia no permitida o no legible')
        payload = Buffer.from(loaded.data).toString('base64')
        mimetype = loaded.mimeType
      }
      if (media.voice) {
        // nota de voz real (`ptt`). Evolution la convierte a OGG/Opus (`encoding`).
        const body = await call('POST', `/message/sendWhatsAppAudio/${inst}`, {
          number: evolutionAddress(to),
          audio: payload,
          encoding: true,
          delay: 500,
          ...quotedOf(to, opts?.replyTo),
        })
        return messageId(body)
      }
      const filename =
        media.filename ?? media.url.split('?')[0]?.split('/').pop() ?? `archivo.${media.type}`
      const body = await call('POST', `/message/sendMedia/${inst}`, {
        number: evolutionAddress(to),
        mediatype: media.type,
        mimetype: mimetype ?? (media.type === 'video' ? 'video/mp4' : 'image/jpeg'),
        media: payload,
        fileName: filename,
        caption: media.caption ?? '',
        delay: 500,
        ...quotedOf(to, opts?.replyTo),
      })
      return messageId(body)
    },

    ...evolutionMessageActions(call, inst),

    async sendTemplate(to, template: TemplateMessage) {
      // Evolution (Baileys) no tiene plantillas aprobadas: se envía el texto equivalente.
      // Las respuestas escritas ("Confirmar visita"…) se interpretan igual que los botones.
      return this.sendText(to, template.fallbackText)
    },

    async sendPresence(to, opts) {
      // Evolution (`sendPresence`): presenceSubscribe → estado → espera `delay` → `paused`, y
      // responde al terminar. `paused` con `delay: 0` lo apaga ya; Baileys usa nuestro LID
      // como remitente si el chat es `@lid` (sendPresenceUpdate de 7.0.0-rc14).
      const paused = opts?.state === 'paused'
      try {
        await call('POST', `/chat/sendPresence/${inst}`, {
          number: evolutionAddress(to),
          presence: paused ? 'paused' : 'composing',
          delay: paused ? 0 : Math.min(Math.max(opts?.durationMs ?? 5000, 500), 20_000),
        })
      } catch {
        // El indicador "escribiendo…" es cosmético: nunca interrumpe el flujo.
      }
    },

    /** grupos del número (`/group/fetchAllGroups`), para elegir dónde avisar al equipo. */
    async listGroups() {
      const list = await call<unknown>('GET', `/group/fetchAllGroups/${inst}?getParticipants=false`)
      return (Array.isArray(list) ? list : [])
        .map((g) => asObj(g))
        .map((g) => ({ id: asStr(g.id), name: asStr(g.subject) || asStr(g.id) }))
        .filter((g) => g.id.endsWith('@g.us'))
        .slice(0, 200)
    },

    async sendToGroup(groupId, text) {
      const jid = groupId.endsWith('@g.us') ? groupId : `${digits(groupId)}@g.us`
      const body = await call('POST', `/message/sendText/${inst}`, { number: jid, text })
      return messageId(body)
    },

    async downloadMedia(ref: MediaRef) {
      const body = await fetchEvolutionMedia(
        fetchFn,
        `${base}/chat/getBase64FromMediaMessage/${inst}`,
        opsKey(),
        ref,
      )
      const b64 = asStr(body.base64)
      if (!b64) throw new ProviderError('upstream', 'Evolution no devolvió la multimedia')
      return {
        data: new Uint8Array(Buffer.from(b64, 'base64')),
        mimeType: asStr(body.mimetype) || ref.mimeType || 'application/octet-stream',
      }
    },

    async connect(opts) {
      if (!cfg.webhookUrl || !cfg.webhookSecret) {
        throw new ProviderError('not_configured', 'Falta la URL o el secreto del webhook')
      }
      let created: Json | null = null
      try {
        created = await call<Json>('POST', '/instance/create', {
          instanceName: cfg.instanceName,
          ...(cfg.instanceToken ? { token: cfg.instanceToken } : {}),
          qrcode: true,
          integration: 'WHATSAPP-BAILEYS',
          ...(opts?.pairingPhone ? { number: digits(opts.pairingPhone) } : {}),
          webhook: webhookConfig(),
        })
        cfg.opsWithInstanceToken = Boolean(cfg.instanceToken)
      } catch (err) {
        const exists =
          err instanceof ProviderError &&
          (err.status === 403 || err.status === 409) &&
          /already|in use|existe/i.test(err.message)
        if (!exists) throw err
        // La instancia ya existía: se configura el webhook (una vez) con el secreto nuevo. Si
        // la creamos nosotros con este token, se sigue usando; si no, la clave global.
        await call('POST', `/webhook/set/${inst}`, { webhook: webhookConfig() })
      }
      const credentialsPatch = { opsWithInstanceToken: Boolean(cfg.opsWithInstanceToken) }
      const current = await state()
      if (current.status === 'connected') return { ...current, credentialsPatch }
      let qr = created ? qrFrom(created) : { qrCode: null, pairingCode: null }
      if (!qr.qrCode) {
        const q = opts?.pairingPhone ? `?number=${digits(opts.pairingPhone)}` : ''
        qr = qrFrom(await call<Json>('GET', `/instance/connect/${inst}${q}`))
      }
      return { ...current, status: 'connecting', ...qr, credentialsPatch }
    },

    async status() {
      const current = await state()
      if (current.status === 'connected') return current
      // Mientras vincula, Evolution regenera el QR cada ~40 s: se pide el vigente.
      try {
        const qr = qrFrom(await call<Json>('GET', `/instance/connect/${inst}`))
        return { ...current, status: qr.qrCode ? 'connecting' : current.status, ...qr }
      } catch {
        return current
      }
    },

    async disconnect() {
      try {
        await call('DELETE', `/instance/logout/${inst}`)
      } catch (err) {
        if (!(err instanceof ProviderError && err.status === 404)) throw err
      }
    },

    setCallRejection: (reject) => setEvolutionCallRejection(call, inst, reject),
    // reinicio de la sesión sin cerrarla.
    async restart() {
      await call('POST', `/instance/restart/${inst}`)
    },

    async remove() {
      try {
        await call('DELETE', `/instance/delete/${inst}`)
      } catch (err) {
        if (!(err instanceof ProviderError && err.status === 404)) throw err
      }
    },
  }
}

// ---------------------------------------------------------------------------
// Webhook entrante
// ---------------------------------------------------------------------------

function textOf(msg: Json): { text: string; quoted: string | null } {
  if (asStr(msg.conversation)) return { text: asStr(msg.conversation).trim(), quoted: null }
  const ext = asObj(msg.extendedTextMessage)
  if (Object.keys(ext).length) {
    const quotedMsg = asObj(asObj(ext.contextInfo).quotedMessage)
    const quoted =
      asStr(quotedMsg.conversation) ||
      asStr(asObj(quotedMsg.extendedTextMessage).text) ||
      asStr(asObj(quotedMsg.imageMessage).caption)
    return { text: asStr(ext.text).trim(), quoted: quoted.trim() || null }
  }
  return { text: '', quoted: null }
}

function parseMessage(data: Json): ParsedWebhook['messages'][number] | null {
  const key = asObj(data.key)
  const remoteJid = asStr(key.remoteJid)
  if (!remoteJid) return null
  const isGroup = remoteJid.endsWith('@g.us')
  // Grupos: el remitente real viene en `participant`.
  const senderJid = isGroup ? asStr(key.participant) || remoteJid : remoteJid
  // teléfono y/o LID del remitente (evolution-identity.ts). Sin teléfono, la clave es el
  // JID `<lid>@lid` (nunca un teléfono inventado).
  const identity = evolutionSenderIdentity(key, isGroup)
  const from = senderKey(identity) ?? senderJid
  const msg = asObj(data.message)
  const messageType = asStr(data.messageType)
  const { text, quoted } = textOf(msg)

  let type: InboundType = text ? 'text' : 'unknown'
  let body = text
  let mediaRef: MediaRef | null = null
  let buttonPayload: string | null = null
  let location: { latitude: number; longitude: number } | null = null
  const id = asStr(key.id)

  const media = (k: string, t: InboundType) => {
    const m = asObj(msg[k])
    type = t
    body = asStr(m.caption).trim()
    mediaRef = {
      id,
      mimeType: asStr(m.mimetype) || undefined,
      filename: asStr(m.fileName) || undefined,
      caption: asStr(m.caption) || undefined,
      voice: m.ptt === true ? true : undefined,
      size: declaredSize(m.fileLength),
    }
  }

  if (msg.buttonsResponseMessage) {
    const b = asObj(msg.buttonsResponseMessage)
    type = 'button'
    body = asStr(b.selectedDisplayText).trim()
    buttonPayload = asStr(b.selectedButtonId) || null
  } else if (msg.templateButtonReplyMessage) {
    const b = asObj(msg.templateButtonReplyMessage)
    type = 'button'
    body = asStr(b.selectedDisplayText).trim()
    buttonPayload = asStr(b.selectedId) || null
  } else if (msg.listResponseMessage) {
    const l = asObj(msg.listResponseMessage)
    type = 'button'
    body = asStr(l.title).trim()
    buttonPayload = asStr(asObj(l.singleSelectReply).selectedRowId) || null
  } else if (msg.imageMessage) media('imageMessage', 'image')
  else if (msg.audioMessage) media('audioMessage', 'audio')
  else if (msg.videoMessage) media('videoMessage', 'video')
  else if (msg.documentMessage) media('documentMessage', 'document')
  else if (msg.stickerMessage || messageType === 'stickerMessage') type = 'sticker'
  else if (msg.locationMessage) {
    const l = asObj(msg.locationMessage)
    type = 'location'
    location = { latitude: Number(l.degreesLatitude), longitude: Number(l.degreesLongitude) }
  } else if (msg.contactMessage) {
    type = 'text'
    body = `[El usuario compartió el contacto de: ${asStr(asObj(msg.contactMessage).displayName) || 'contacto'}]`
  } else if (messageType === 'reactionMessage' || msg.reactionMessage) type = 'unknown'

  const ts = Number(data.messageTimestamp)
  return {
    provider: 'evolution',
    from,
    replyTo: isGroup ? remoteJid : senderJid,
    messageId: id,
    type,
    text: body,
    mediaRef,
    fromMe: key.fromMe === true,
    isGroup,
    buttonPayload,
    senderName: asStr(data.pushName) || null,
    timestamp: Number.isFinite(ts) && ts > 0 ? new Date(ts * 1000) : new Date(),
    quotedText: quoted,
    location,
    waIdentity: identity,
  }
}

/** Normaliza el cuerpo de un webhook de Evolution (eventos en minúscula con punto o en mayúscula). */
export function parseEvolutionWebhook(body: unknown): ParsedWebhook {
  const root = asObj(body)
  const event = asStr(root.event).toLowerCase().replaceAll('_', '.')
  const out: ParsedWebhook = { messages: [], events: [] }
  const items = Array.isArray(root.data) ? root.data.map(asObj) : [asObj(root.data)]

  if (event === 'messages.upsert') {
    for (const d of items) {
      // reacción, borrado o edición dentro del upsert → actualización (no es mensaje nuevo).
      const update = upsertAsUpdate(d)
      if (update) {
        out.updates = [...(out.updates ?? []), update]
        // la reacción conserva quién, en qué chat y a qué mensaje (👍/👎 del copiloto).
        const reaction = update.kind === 'reaction' ? reactionMessage(d, parseMessage(d)) : null
        if (reaction) out.reactions = [...(out.reactions ?? []), reaction]
        continue
      }
      const m = parseMessage(d)
      if (m) out.messages.push(enrichEvolutionMessage(d, m))
    }
  } else if (
    event === 'messages.update' ||
    event === 'messages.delete' ||
    event === 'messages.edited' ||
    event === 'send.message'
  ) {
    out.updates = evolutionUpdates(event, items)
  } else if (event === 'presence.update') {
    out.presence = evolutionPresence(items)
  } else if (event === 'call') {
    out.calls = evolutionCalls(items)
  } else if (event === 'connection.update') {
    const d = items[0] ?? {}
    const s = asStr(d.state)
    const status = s === 'open' ? 'connected' : s === 'connecting' ? 'connecting' : 'disconnected'
    const wuid = asStr(d.wuid)
    const ev: ChannelEvent = { kind: 'connection', status }
    if (wuid) ev.phoneNumber = phoneFromJid(wuid)
    out.events.push(ev)
  } else if (event === 'qrcode.updated') {
    const d = items[0] ?? {}
    const b64 = asStr(asObj(d.qrcode).base64) || asStr(d.base64)
    if (b64) {
      out.events.push({
        kind: 'qrcode',
        qrCode: b64.startsWith('data:') ? b64 : `data:image/png;base64,${b64}`,
      })
    }
  }
  return out
}
