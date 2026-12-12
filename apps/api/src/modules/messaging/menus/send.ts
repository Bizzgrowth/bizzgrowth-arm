import {
  type AssistantMenusConfig,
  type MessageMenu,
  metaBodyFits,
  numberedMenuText,
  type OptionsMessage,
  usableOptions,
  withOfficialFormat,
} from '@inmobiliaria/contracts'
import { eq } from 'drizzle-orm'
import { messages } from '../../../db/schema'
import { errorMessage } from '../../../integrations/http'
import { ProviderError } from '../../../integrations/whatsapp'
import type { ResolvedChannel } from '../../whatsapp/channels'
import { markDelivery, sendTextReliable } from '../outbound'
import type { PipelineDeps } from '../pipeline/shared'
import { botCtx, insertMessage, logStep } from '../store'
import { bodyListsOptions, endsWithQuestion, hasOwnQuestion } from './dedupe'

/*
 * Envío de un «mensaje con opciones» por CAPACIDAD de la vía (COPILOTO-REGLAS.md D1):
 *  - la vía tiene `sendOptions` (API oficial de Meta) → botones (≤ 3) o lista (4–10) reales, con
 *    el encabezado, el pie y el botón de la lista de la inmobiliaria. Si el cuerpo no cabe en el
 *    interactivo (1024 botones / 4096 lista), el cuerpo sale antes como texto y el menú lleva la
 *    introducción. Si Meta rechaza el interactivo, sale el menú NUMERADO (el cliente nunca se
 *    queda sin respuesta) y queda el error con su código en el monitor (`send_menu`).
 *  - QR (Evolution) y cualquier otra vía → texto con el menú numerado según el formato de la
 *    inmobiliaria. Nunca sendButtons/sendList/sendPoll por QR.
 * El mensaje queda en la conversación con `details.menu` (opciones, cómo salió y hasta cuándo
 * vale) para interpretar la respuesta (`resolve.ts`) y mostrar los chips en la Bandeja.
 */

export interface DeliverMenuInput {
  tenantId: string
  leadId: string
  conversationId: string
  phone: string
  to: string
  menu: OptionsMessage
  /** Introducción a usar como cuerpo si el texto no cabe en el interactivo. */
  intro: string
  /** El texto SIN la introducción (lo que sale antes si el cuerpo no cabe). */
  text?: string
  /**
   * La respuesta de la IA que acompaña al menú (en el mismo mensaje o justo antes). Si pregunta
   * algo («¿cuántas habitaciones?»), un número suelto NO elige una opción (`resolve.ts`).
   */
  replyText?: string
  /** Caso (`after_property`…) o quién lo pidió. */
  source: string
  config: AssistantMenusConfig
  tokens?: number
  /** detalles extra del mensaje (p. ej. `{ automation: 'visit_survey' }`). */
  details?: Record<string, unknown>
}

export interface DeliverMenuResult {
  ok: boolean
  queued?: boolean
  messageId: string | null
  kind: MessageMenu['kind'] | null
}

type Recorded = { rowId: string; menu: MessageMenu }

async function record(
  deps: PipelineDeps,
  channel: ResolvedChannel,
  a: DeliverMenuInput,
  content: string,
  menu: MessageMenu,
): Promise<Recorded> {
  const row = await deps.data.withTenant(botCtx(a.tenantId), (tx) =>
    insertMessage(tx, {
      tenantId: a.tenantId,
      conversationId: a.conversationId,
      leadId: a.leadId,
      role: 'assistant',
      content,
      deliveryStatus: 'pending',
      tokensUsed: a.tokens ?? 0,
      channelId: channel.row.id,
      extra: { kind: 'text', details: { ...a.details, menu } },
    }),
  )
  return { rowId: row.id, menu }
}

/** Texto simple registrado (cuerpo largo antes del interactivo). */
async function plainText(
  deps: PipelineDeps,
  channel: ResolvedChannel,
  a: DeliverMenuInput,
  text: string,
) {
  const row = await deps.data.withTenant(botCtx(a.tenantId), (tx) =>
    insertMessage(tx, {
      tenantId: a.tenantId,
      conversationId: a.conversationId,
      leadId: a.leadId,
      role: 'assistant',
      content: text,
      deliveryStatus: 'pending',
      tokensUsed: a.tokens ?? 0,
      channelId: channel.row.id,
    }),
  )
  const res = await sendTextReliable(deps, channel, { ...base(a), text, messageRowId: row.id })
  await markDelivery(
    deps,
    row.id,
    res.ok ? 'sent' : res.queued ? 'pending' : 'failed',
    res.messageId,
  )
  return res
}

const base = (a: DeliverMenuInput) => ({
  tenantId: a.tenantId,
  leadId: a.leadId,
  phone: a.phone,
  to: a.to,
})

/** Menú numerado como texto (QR, vías sin botones o respaldo si Meta lo rechaza). */
async function sendNumbered(
  deps: PipelineDeps,
  channel: ResolvedChannel,
  a: DeliverMenuInput,
  msg: OptionsMessage,
  meta: Omit<MessageMenu, 'kind'>,
): Promise<DeliverMenuResult> {
  const text = numberedText(msg, a)
  const rec = await record(deps, channel, a, msg.body, { ...meta, kind: 'numbered' })
  const res = await sendTextReliable(deps, channel, { ...base(a), text, messageRowId: rec.rowId })
  await markDelivery(
    deps,
    rec.rowId,
    res.ok ? 'sent' : res.queued ? 'pending' : 'failed',
    res.messageId,
  )
  return { ok: res.ok, queued: res.queued, messageId: res.messageId, kind: 'numbered' }
}

/**
 * (P9): si el texto de la IA YA enumera estas opciones en su orden (el listado con precios),
 * no se repiten debajo: sale el texto (con la introducción si no cierra con pregunta). Si no, el
 * menú numerado de siempre.
 */
function numberedText(msg: OptionsMessage, a: DeliverMenuInput): string {
  if (!bodyListsOptions(msg.body, msg.options)) return numberedMenuText(msg, a.config.qr)
  const body = msg.body.trim()
  return endsWithQuestion(body) ? body : `${body}\n\n${a.intro}`
}

export async function deliverMenu(
  deps: PipelineDeps,
  channel: ResolvedChannel,
  a: DeliverMenuInput,
): Promise<DeliverMenuResult> {
  const options = usableOptions(a.menu.options)
  if (options.length === 0) return { ok: false, messageId: null, kind: null }
  const now = deps.integrations.clock.now()
  const meta = {
    options: options.map((o) => ({ id: o.id, title: o.title, description: o.description ?? null })),
    source: a.source,
    expiresAt: new Date(now.getTime() + a.config.expires_minutes * 60_000).toISOString(),
    // «¿cuál te llama la atención? dime el número» es la pregunta del menú, no una propia.
    pendingQuestion: hasOwnQuestion(a.replyText ?? ''),
  }
  const send = channel.provider.sendOptions?.bind(channel.provider)
  if (!send) return sendNumbered(deps, channel, a, { ...a.menu, options }, meta)

  // API oficial: botones o lista reales con el formato de la inmobiliaria.
  let msg = withOfficialFormat({ ...a.menu, options }, a.config.official)
  if (!metaBodyFits(msg.body, options.length, msg.kind)) {
    const first = await plainText(deps, channel, a, a.text?.trim() || msg.body)
    if (!first.ok) return { ok: false, queued: first.queued, messageId: null, kind: null }
    msg = { ...msg, body: a.intro }
  }
  const kind = options.length > 3 || msg.kind === 'list' ? 'list' : 'buttons'
  const rec = await record(deps, channel, a, msg.body, {
    ...meta,
    kind,
    header: msg.header ?? null,
    footer: msg.footer ?? null,
    button: kind === 'list' ? (msg.button ?? null) : null,
  })
  try {
    const res = await send(a.to, msg)
    await markDelivery(deps, rec.rowId, 'sent', res.messageId)
    return { ok: true, messageId: res.messageId, kind }
  } catch (err) {
    const code = err instanceof ProviderError ? err.code : 'unknown'
    await logStep(deps, {
      tenantId: a.tenantId,
      phone: a.phone,
      leadId: a.leadId,
      step: 'send_whatsapp',
      status: 'error',
      details: {
        reason: 'menu_rejected',
        code,
        error: errorMessage(err).slice(0, 300),
        fallback: 'numbered',
      },
    })
    deps.logger.warn(
      { tenantId: a.tenantId, code, err: errorMessage(err) },
      'menú interactivo rechazado por la vía: se envía numerado',
    )
    // El mismo mensaje pasa a «menú numerado» (sin una burbuja fallida de más en la Bandeja).
    const numbered: MessageMenu = {
      ...rec.menu,
      kind: 'numbered',
      header: null,
      footer: null,
      button: null,
    }
    await deps.data.withTenant(botCtx(a.tenantId), (tx) =>
      tx
        .update(messages)
        .set({ details: { ...a.details, menu: numbered } })
        .where(eq(messages.id, rec.rowId)),
    )
    const text = numberedText(msg, a)
    const res = await sendTextReliable(deps, channel, { ...base(a), text, messageRowId: rec.rowId })
    await markDelivery(
      deps,
      rec.rowId,
      res.ok ? 'sent' : res.queued ? 'pending' : 'failed',
      res.messageId,
    )
    return { ok: res.ok, queued: res.queued, messageId: res.messageId, kind: 'numbered' }
  }
}
