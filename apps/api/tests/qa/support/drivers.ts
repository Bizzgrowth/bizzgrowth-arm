import type { InboundMessage } from '../../../src/integrations/whatsapp'
import type { QaApp } from './app'
import { type Horizonte, LINE } from './seed-horizonte'

/*
 * Conductores de conversación: un CLIENTE que escribe a la línea y una PERSONA del equipo
 * que le habla al copiloto (chat directo o grupo). Todo entra por la cola `inbound` como el
 * webhook; `espera()` deja correr el tiempo REAL hasta que el chat se calma (sin trabajos vivos de
 * ese contacto y sin envíos nuevos durante unos segundos) y devuelve lo que la línea envió.
 */

export interface Linea {
  quien: string
  texto: string
  /** Segundos desde el inicio del escenario. */
  t: number
}

export interface Salida {
  kind: string
  texto: string
  id: string
  /** Mensaje citado por la respuesta (copiloto en grupo). */
  quoted: string | null
  /** Hora del envío (ms). */
  at: number
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
let seq = 0
const nextId = (p: string) => `${p}-${++seq}-${Date.now()}`

/** Medios que «descarga» el proveedor falso (id → bytes reales). */
export const mediaBytes = new Map<string, { data: Uint8Array; mimeType: string }>()

export function installMedia(app: QaApp) {
  const original = app.provider.provider.downloadMedia.bind(app.provider.provider)
  app.provider.provider.downloadMedia = async (ref) => mediaBytes.get(ref.id) ?? original(ref)
}

abstract class Chat {
  readonly log: Linea[] = []
  protected readonly t0 = Date.now()
  private seen = 0
  private lastIn = 0
  constructor(
    protected readonly app: QaApp,
    protected readonly g: Horizonte,
    /** Clave de los trabajos de este contacto (dígitos del teléfono). */
    protected readonly busyKey: string,
  ) {}

  protected abstract chatTo(): string
  protected secs = () => Math.round((Date.now() - this.t0) / 100) / 10

  protected async push(
    m: Partial<InboundMessage> & { from: string; replyTo: string },
    who: string,
  ) {
    this.lastIn = Date.now()
    this.log.push({ quien: who, texto: m.text || `[${m.type}]`, t: this.secs() })
    const id = m.messageId ?? nextId('QA')
    await this.app.receive({
      tenantId: this.g.tenantId,
      channelId: this.g.channelId,
      provider: 'evolution',
      messageId: id,
      type: 'text',
      text: '',
      mediaRef: null,
      fromMe: false,
      isGroup: false,
      buttonPayload: null,
      senderName: who,
      timestamp: new Date(),
      ...m,
    })
    return id
  }

  private outs(to: string) {
    const out: { i: number; s: QaApp['provider']['sent'][number] }[] = []
    this.app.provider.sent.forEach((s, i) => {
      if (
        s.to.replace(/\D/g, '') === to.replace(/\D/g, '') &&
        s.to.includes('@') === to.includes('@')
      )
        out.push({ i, s })
    })
    return out
  }

  /** Deja correr el tiempo real hasta que el chat se calma y devuelve lo nuevo que salió. */
  async espera(o: { quietMs?: number; maxMs?: number } = {}): Promise<Salida[]> {
    const quiet = o.quietMs ?? 3500
    const until = Date.now() + (o.maxMs ?? 150_000)
    await sleep(400)
    for (;;) {
      const outs = this.outs(this.chatTo())
      const lastOut = outs.length ? (this.app.sentAt[outs.at(-1)?.i ?? 0] ?? 0) : 0
      const calm =
        !this.app.busy(this.busyKey) && Date.now() - Math.max(lastOut, this.lastIn) > quiet
      if (calm || Date.now() > until) break
      await sleep(500)
    }
    const all = this.outs(this.chatTo()).filter(
      ({ s }) =>
        s.kind === 'text' || s.kind === 'media' || s.kind === 'options' || s.kind === 'edit',
    )
    const fresh = all.slice(this.seen)
    this.seen = all.length
    const res = fresh.map(({ i, s }) => ({
      kind: s.kind,
      texto:
        s.kind === 'media'
          ? `[${s.media?.type ?? 'media'}${s.media?.caption ? `: ${s.media.caption}` : ''}]`
          : s.kind === 'options'
            ? `${s.options?.body ?? ''} [opciones]`
            : s.kind === 'edit'
              ? `[editó ${s.target}] ${s.text ?? ''}`
              : (s.text ?? ''),
      id: this.app.sentIds[i] ?? '',
      quoted: s.opts?.replyTo?.id ?? null,
      at: this.app.sentAt[i] ?? Date.now(),
    }))
    // Hora REAL del envío (no la de cuando se recogió): mide bien la demora de cada respuesta.
    for (const r of res)
      this.log.push({ quien: 'IA', texto: r.texto, t: Math.round((r.at - this.t0) / 100) / 10 })
    this.log.sort((a, b) => a.t - b.t)
    return res
  }

  /** Todo lo que la línea envió a este chat (textos), en orden. */
  textos() {
    return this.log.filter((l) => l.quien === 'IA').map((l) => l.texto)
  }
}

export class Cliente extends Chat {
  readonly digits: string
  constructor(
    app: QaApp,
    g: Horizonte,
    readonly phone: string,
    readonly nombre = 'Cliente',
  ) {
    super(app, g, phone.slice(1))
    this.digits = phone.slice(1)
  }
  protected chatTo() {
    return this.digits
  }
  /** Caracteres de la última respuesta que el cliente aún no ha «leído». */
  private porLeer = 0
  /** Cliente que contesta apenas llega la respuesta (sin tiempo de lectura). */
  rapido = false
  override async espera(o: { quietMs?: number; maxMs?: number } = {}) {
    const r = await super.espera(o)
    this.porLeer = r.reduce((n, x) => n + x.texto.length, 0)
    return r
  }
  /**
   * Tiempo humano antes de contestar: leer lo que llegó (~50 caracteres/s, 2–10 s) y escribir
   * (~7 caracteres/s, hasta 8 s), menos los segundos de calma que ya esperó `espera`. Una persona
   * no contesta en 4 s a cada mensaje (el antiabuso lo toma por un bot). `QA_PENSAR=0` lo apaga.
   */
  private async pensar(text: string) {
    if (process.env.QA_PENSAR === '0' || this.rapido || this.porLeer === 0) return
    const leer = Math.min(10_000, 2_000 + (this.porLeer / 50) * 1000)
    const escribir = Math.min(8_000, (text.length / 7) * 1000)
    this.porLeer = 0
    await sleep(Math.max(0, leer + escribir - 3_500))
  }
  async escribe(text: string, o: Partial<InboundMessage> = {}) {
    await this.pensar(text)
    return this.push(
      {
        from: this.phone,
        waIdentity: { phone: this.phone, lid: null, bsuid: null },
        replyTo: this.digits,
        type: 'text',
        text,
        ...o,
      },
      'cliente',
    )
  }
  /** Varios mensajes seguidos, con `gapMs` reales entre uno y otro. */
  async rafaga(texts: string[], gapMs = 1500) {
    for (const [i, x] of texts.entries()) {
      await this.escribe(x)
      if (i < texts.length - 1) await sleep(gapMs)
    }
  }
  /** Nota de voz real (bytes) del cliente. */
  voz(data: Uint8Array) {
    const id = nextId('AUD')
    mediaBytes.set(id, { data, mimeType: 'audio/wav' })
    return this.escribe('', {
      messageId: id,
      type: 'audio',
      mediaRef: { id, mimeType: 'audio/wav', voice: true },
    })
  }
  /** foto del cliente (bytes JPEG mínimos del proveedor falso) con su pie de foto. */
  foto(caption = '') {
    const id = nextId('IMG')
    return this.escribe(caption, {
      messageId: id,
      type: 'image',
      mediaRef: { id, mimeType: 'image/jpeg', caption },
    })
  }
  /** Una sola respuesta (los textos que llegaron) unidos. */
  static unir(s: Salida[]) {
    return s
      .filter((x) => x.kind !== 'media')
      .map((x) => x.texto)
      .join('\n')
  }
}

export class Persona extends Chat {
  private chat: string
  constructor(
    app: QaApp,
    g: Horizonte,
    readonly nombre: string,
    readonly phone: string,
    /** null = chat directo; si no, el id del grupo. */
    readonly group: string | null,
  ) {
    super(app, g, phone.slice(1))
    this.chat = group ?? phone
  }
  protected chatTo() {
    return this.chat
  }
  private base(o: Partial<InboundMessage>) {
    return {
      from: this.phone,
      waIdentity: { phone: this.phone, lid: null, bsuid: null },
      replyTo: this.chat,
      isGroup: this.group !== null,
      ...o,
    }
  }
  /** Mensaje de texto. En grupo, con mención a la línea salvo `mencion: false`. */
  dice(text: string, o: Partial<InboundMessage> & { mencion?: boolean } = {}) {
    const { mencion = true, ...rest } = o
    const line = LINE
    const withMention = this.group !== null && mencion && !rest.quotedId
    return this.push(
      this.base({
        type: 'text',
        text: withMention ? `@${line.slice(1)} ${text}` : text,
        ...(withMention ? { mentions: [`${line.slice(1)}@s.whatsapp.net`] } : {}),
        ...rest,
      }),
      this.nombre,
    )
  }
  /** Responde (cita) un mensaje de la línea. */
  responde(text: string, quotedId: string, quotedText?: string) {
    return this.dice(text, {
      quotedId,
      quotedText: quotedText ?? null,
      quotedParticipant: `${LINE.slice(1)}@s.whatsapp.net`,
      mencion: false,
    })
  }
  /** SÍ a SU resumen pendiente (en grupo citándolo; en directo suelto). */
  async si(text = 'sí') {
    if (this.group === null) return this.dice(text)
    const [p] = await this.app.admin<{ summary_message_id: string | null }[]>`
      select a.summary_message_id from public.copilot_actions a
      join public.copilot_members m on m.id = a.member_id
      where a.tenant_id = ${this.g.tenantId} and m.phone = ${this.phone} and a.status = 'pending'
      order by a.updated_at desc limit 1`
    if (!p?.summary_message_id) return this.dice(text)
    return this.responde(text, p.summary_message_id)
  }
  /** Id del resumen pendiente de esta persona (o null). */
  async pendiente() {
    const [p] = await this.app.admin<{ summary_message_id: string | null }[]>`
      select a.summary_message_id from public.copilot_actions a
      join public.copilot_members m on m.id = a.member_id
      where a.tenant_id = ${this.g.tenantId} and m.phone = ${this.phone} and a.status = 'pending'
      order by a.updated_at desc limit 1`
    return p?.summary_message_id ?? null
  }
  reacciona(targetId: string, emoji: string) {
    return this.push(
      this.base({
        type: 'reaction',
        text: '',
        reaction: { action: 'react', emoji, mid: targetId },
      }),
      `${this.nombre} (reacción ${emoji})`,
    )
  }
  /** Foto (bytes JPEG mínimos del proveedor falso), con o sin pie de foto / mención. */
  foto(o: { caption?: string; mencion?: boolean } = {}) {
    const id = nextId('IMG')
    const caption = o.caption ?? ''
    const line = LINE.slice(1)
    const mention = this.group !== null && o.mencion
    return this.push(
      this.base({
        messageId: id,
        type: 'image',
        text: mention ? `@${line} ${caption}` : caption,
        mediaRef: { id, mimeType: 'image/jpeg', caption },
        ...(mention ? { mentions: [`${line}@s.whatsapp.net`] } : {}),
      }),
      `${this.nombre} (foto)`,
    )
  }
  voz(data: Uint8Array, quotedId?: string) {
    const id = nextId('AUD')
    mediaBytes.set(id, { data, mimeType: 'audio/wav' })
    return this.push(
      this.base({
        messageId: id,
        type: 'audio',
        text: '',
        mediaRef: { id, mimeType: 'audio/wav', voice: true },
        ...(quotedId ? { quotedId, quotedParticipant: `${LINE.slice(1)}@s.whatsapp.net` } : {}),
      }),
      `${this.nombre} (nota de voz)`,
    )
  }
}
