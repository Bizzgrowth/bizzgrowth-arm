import { maskPhone } from '@inmobiliaria/contracts'
import type { InboundJob, PipelineDeps } from '../messaging/pipeline/shared'
import { botCtx, logStep, tenantInfo } from '../messaging/store'
import * as repo from '../properties/repo'
import type { ResolvedChannel } from '../whatsapp/channels'
import { quotedPreviewNote } from './actions/image-store'
import { showPhotos } from './actions/photos'
import { handleAiOps } from './actions/run-queries'
import type { ActionCtx } from './actions/types'
import { AI_UNAVAILABLE, askAi, invalidFailure } from './ai-call'
import { confirmProposal, proposeOps, resolveChoice } from './confirm'
import { messageEmoji } from './confirm-emojis'
import { buildContext, type CopilotRefs } from './context'
import { dailyCap, inputTooBig } from './daily-cap'
import { reportFailure } from './errors'
import { describeFeatures, loadFeatureState, offersWebSearch } from './features'
import { fichaText } from './format'
import { type CopilotChat, ignore, type MemberRow, quotedFromAuthorized } from './gate'
import { humanize, refNames } from './humanize'
import { fichaLinks, guardParams, keepKnownUrls, publicationLine } from './links'
import { remapPendingRefs } from './pending-refs'
import {
  closeProposal,
  isNo,
  isYes,
  type ProposalPayload,
  pendingOf,
  proposalBySummary,
} from './proposals'
import { copilotScope } from './scope'
import {
  bufferedMedia,
  COPILOT_HISTORY,
  type CopilotAttachment,
  chatHistory,
  type MediaRef,
  quotedForOther,
  quoteOf,
  recordIn,
  replyInChat,
} from './store'
import { takeVoiceLead, type VoiceLead } from './voice-summary'
import { waFormat } from './wa-format'
import { yesBinding, yesNotBoundText } from './yes-binding'

/*
 * TURNO de una persona AUTORIZADA (ya pasó todos los filtros de gate.ts):
 *   1. SÍ / NO (sin IA): confirma o cancela SU propuesta pendiente (citando el resumen o suelta);
 *      la de otra persona no se puede confirmar.
 *   2. Lo demás va a la IA (`/copilot/run`) con el contexto de ESTA inmobiliaria; la intención que
 *      vuelve se valida aquí: consultas se responden, acciones se PROPONEN (confirm.ts).
 * Si la IA falla se le dice a la persona qué pasó (código `ai_unavailable` / `ai_invalid` con su
 * motivo en el monitor).
 * en un chat DIRECTO el SÍ suelto vale y los textos no piden citar; cada apartamento
 * publicado viaja a la IA con su URL pública y la ficha/«Guardado» la muestran (links.ts).
 */

const MENTION = /@\d{5,25}\b/g
/** El pedido habla de fotos: solo entonces se suman las que mandó sin mención. */
const PHOTO_REQUEST = /\b(fotos?|im[aá]gen(es)?|portada|[aá]lbum)\b/i
export const cleanText = (text: string) => text.replace(MENTION, '').replace(/\s+/g, ' ').trim()
/** Acciones cuyo `text` le llega a un cliente. */
const MESSAGE_ACTIONS = new Set(['send_message', 'resume_and_reply'])
const READ_ONLY_NOTE =
  'Tu nivel es «Solo consultar»: para hacer cambios por aquí, el administrador te debe dar el nivel «Consultar y hacer cambios».'

/** La propuesta pendiente tal como la ve la IA: con las referencias de ESTE turno. */
const pendingForAi = (p: ProposalPayload, refs: CopilotRefs) => ({
  ...p,
  ai: remapPendingRefs(p.ai ?? [], p.refs, refs),
})

const emptyRefs = (): CopilotRefs => ({
  P: new Map(),
  L: new Map(),
  E: new Map(),
  U: new Map(),
  O: new Map(),
  A: new Map(),
})

export interface TurnInput {
  channel: ResolvedChannel
  chat: CopilotChat
  member: MemberRow
  job: InboundJob
  media: MediaRef | null
  /** nota de voz guardada (la Bandeja › Copiloto la reproduce). */
  attachment?: CopilotAttachment | null
  /** resumen de la nota de voz larga: va arriba de la PRIMERA respuesta (un solo mensaje). */
  lead?: VoiceLead | null
}

export async function runCopilotTurn(deps: PipelineDeps, t: TurnInput) {
  const { chat, member, job } = t
  const tenantId = job.tenantId
  const now = deps.integrations.clock.now()
  const text = cleanText(job.text)
  // (B7): un mensaje que es SOLO emojis NUNCA va a la IA. Vale como el SÍ / NO escrito (mismas
  // reglas de abajo) si es de la lista de la inmobiliaria y «como mensaje» está encendido; si no, o
  // si no hay nada que confirmar, queda registrado sin atenderlo (un 👍 de «gracias» no responde).
  const emoji = t.media ? null : await messageEmoji(deps, tenantId, text)
  const quoted = job.quotedId ? await proposalBySummary(deps, tenantId, job.quotedId) : null
  if (emoji?.only) {
    const waiting =
      emoji.vote &&
      (quoted?.status === 'pending' || (await pendingOf(deps, tenantId, chat.chat, member.id)))
    if (!waiting) {
      const reason = emoji.vote ? 'emoji_no_pending' : 'emoji_only'
      const messageId = job.messageId
      await recordIn(deps, { tenantId, chat, member, messageId, text, status: 'ignored', reason })
      await ignore(deps, job, chat, reason)
      return
    }
  }
  await recordIn(deps, {
    tenantId,
    chat,
    member,
    messageId: job.messageId,
    text,
    status: 'handled',
    // la foto que vino con el pedido y la nota de voz se ven en la Bandeja › Copiloto.
    media: t.media,
    attachment: t.attachment ?? null,
  })
  const say = async (body: string, log?: string) => {
    const head = await takeVoiceLead(t.lead)
    return replyInChat(deps, t.channel, {
      tenantId,
      chat,
      to: job.replyTo,
      text: head ? `${head}\n\n${body}` : body,
      quote: quoteOf(job),
      log,
      // cada respuesta queda en el hilo de ESA persona (y sale citando su mensaje).
      member,
    })
  }
  const info = await deps.data.withTenant(botCtx(tenantId), (tx) => tenantInfo(tx, tenantId))
  const timezone = info?.settings.timezone ?? 'America/Bogota'
  const sender = member.phone ? maskPhone(member.phone) : 'WhatsApp con número oculto'
  const scope = await copilotScope(deps, tenantId, member, sender)
  const base: Omit<ActionCtx, 'refs' | 'media'> = {
    deps,
    scope,
    member,
    channel: t.channel,
    chat,
    timezone,
    now,
    requestId: job.messageId,
    // las imágenes se envían al chat y citar una vista previa edita ESA.
    replyTo: job.replyTo,
    quotedId: job.quotedId ?? null,
    text,
  }

  // 0. Respuesta con el número de una opción (p. ej. cuál de varios propietarios).
  const waiting = await pendingOf(deps, tenantId, chat.chat, member.id)
  if (waiting && (waiting.payload as { choice?: unknown }).choice) {
    const ctx0: ActionCtx = { ...base, refs: emptyRefs(), media: [] }
    if (await resolveChoice(ctx0, waiting, text, say)) return
  }

  // 1. SÍ / NO.
  const yes = isYes(text) || emoji?.vote === 'yes'
  const no = isNo(text) || emoji?.vote === 'no'
  if ((yes || no) && quoted?.status === 'pending' && quoted.memberId !== member.id) {
    await say('Solo quien pidió ese cambio lo puede confirmar.')
    return
  }
  if (yes || no) {
    const pending = await pendingOf(deps, tenantId, chat.chat, member.id)
    if (!pending) {
      await say('No tengo nada pendiente por confirmar.')
      return
    }
    if (no) {
      await closeProposal(deps, pending.id, 'cancelled', 'cancelada por la persona', now)
      await say('Listo, no hice nada.')
      return
    }
    // Auditoría A2: el SÍ debe ir ligado al resumen (vencida: confirmProposal lo dice).
    const bound = await yesBinding(deps, {
      tenantId,
      chat: chat.chat,
      group: chat.group,
      quotedId: job.quotedId ?? null,
      pending,
      messageId: job.messageId,
    })
    const choosing = Boolean((pending.payload as { choice?: unknown }).choice)
    if (bound !== 'bound' && !choosing && pending.expiresAt.getTime() >= now.getTime()) {
      await say(yesNotBoundText(bound, chat.group))
      return
    }
    await say(await confirmProposal({ ...base, refs: emptyRefs(), media: [] }, pending))
    return
  }

  // 2. IA (antes, los topes de la auditoría B1/M6: largo, fotos y pedidos en 24 h).
  const pending = await pendingOf(deps, tenantId, chat.chat, member.id)
  // Producción: una foto suelta (sin @ ni respuesta) se sumaba a CUALQUIER pedido de los
  // 2 min siguientes y terminó publicada. Las fotos guardadas solo cuentan si este pedido habla de
  // fotos o responde a una de ellas («únicamente con menciones o respuesta», el dueño).
  // las fotos también le sirven a quien puede editar o analizar imágenes con IA.
  const takesPhotos = member.canEdit || member.canImages || member.canAnalyze
  const buffered = takesPhotos ? await bufferedMedia(deps, tenantId, chat.chat, member.id, now) : []
  const repliesToPhoto = Boolean(job.quotedId && buffered.some((m) => m.id === job.quotedId))
  const album = PHOTO_REQUEST.test(text) || repliesToPhoto ? buffered : []
  const media = [...album, ...(t.media && takesPhotos ? [t.media] : [])]
  const over =
    inputTooBig({ text, photos: media.length }) ??
    (await dailyCap(deps, { tenantId, memberId: member.id, now }))
  if (over) {
    await say(await reportFailure(deps, tenantId, over, { stage: 'limits' }))
    return
  }
  const context = await scope.db.read((tx) =>
    buildContext(tx, { timezone, withOwners: member.canEdit, now }),
  )
  // la URL pública de cada apartamento publicado (la IA solo puede dar esas).
  const fichaLink = await fichaLinks(deps, scope.auth.tenant.slug)
  const panelLink = `${deps.env.PUBLIC_APP_URL.replace(/\/+$/, '')}/propiedades`
  const knownUrls = new Set<string>([panelLink])
  context.properties = context.properties.map((row) => {
    const id = context.refs.P.get(String(row.ref))
    const url = id ? fichaLink({ id, status: String(row.status) }) : null
    if (url) knownUrls.add(url)
    return url ? { ...row, url } : row
  })
  // Citó una VISTA PREVIA suya: la IA sabe cuál es (antes preguntaba «¿cuál de las dos?»).
  const previewNote = job.quotedId
    ? await quotedPreviewNote(
        deps,
        { tenantId, chat: chat.chat, memberId: member.id },
        job.quotedId,
      )
    : null
  const quotedText =
    previewNote ??
    (job.quotedText && (await quotedFromAuthorized(deps, chat, job))
      ? job.quotedText.slice(0, COPILOT_HISTORY.quotedChars)
      : null)
  const history = await chatHistory(deps, { tenantId, chat, memberId: member.id, now })
  const featureState = await loadFeatureState(deps, { tenantId, member, now })
  const out = await askAi(deps, {
    tenantId,
    tenantName: info?.name ?? '',
    timezone,
    now,
    member,
    scope,
    text,
    // Auditoría 2 (H-CITA): el texto citado de alguien NO autorizado no llega a la IA.
    quoted: quotedText,
    quotedForOther: await quotedForOther(deps, {
      tenantId,
      chat: chat.chat,
      quotedId: job.quotedId,
      memberId: member.id,
    }),
    images: media.length,
    history,
    context,
    features: describeFeatures(featureState),
    teamDestinations: featureState.teamTargets,
    offer: { webSearch: offersWebSearch(featureState) },
    pending: pending ? pendingForAi(pending.payload as ProposalPayload, context.refs) : null,
  })
  if (!out?.intent) {
    // Nunca un silencio para quien pidió algo: se le dice qué pasó (y queda con su código).     // `ai_invalid` lleva en el monitor y el log el MOTIVO (código sin datos del pedido) y si hubo
    // reintento con retroalimentación.
    const invalid = Boolean(out) && out?.error !== 'unavailable'
    const reason = out?.invalid_reason ?? (invalid ? 'bad_json' : null)
    await say(
      await reportFailure(
        deps,
        tenantId,
        invalid ? invalidFailure(reason) : AI_UNAVAILABLE,
        invalid ? { stage: 'ai', reason, retried: (out?.retries ?? 0) > 0 } : { stage: 'ai' },
      ),
    )
    return
  }
  // (B12): lo que dijo la persona en este turno, para que el SERVIDOR compruebe que nombró el
  // apartamento de un cambio (property-guard.ts), sin depender de que el modelo pregunte.
  const said = [
    text,
    quotedText ?? '',
    ...history.map((h) => h.text),
    (pending?.payload as ProposalPayload | undefined)?.summary ?? '',
  ].join('\n')
  const ctx: ActionCtx = { ...base, refs: context.refs, media, said, asked: text }
  await logStep(deps, {
    tenantId,
    step: 'copilot_turn',
    status: 'ok',
    details: {
      intent: out.intent,
      ...(out.retries ? { retried: true } : {}),
      ...(out.skipped_ops ? { skipped_ops: out.skipped_ops } : {}),
    },
  })
  // + auditoría 2 (H-URL): en TODO texto de la IA solo salen enlaces del dominio propio
  // (`PUBLIC_APP_URL`, host exacto; también los enlaces sin esquema o en mayúsculas).
  // y nunca referencias internas (P1, L1…) ni estados en inglés (humanize.ts).
  const names = refNames(context)
  // y legible en WhatsApp (líneas y listas, sin Markdown que no se ve: wa-format.ts).
  const safe = (text: string) => waFormat(humanize(keepKnownUrls(text, knownUrls), names))
  // Lo que irá a un CLIENTE: sin referencias, pero sus palabras («open house») no se traducen.
  const forClient = (text: string) =>
    humanize(keepKnownUrls(text, knownUrls), names, { statuses: false })
  // En los parámetros las referencias SÍ van (P1 → id); solo el texto para el cliente se limpia.
  const ops = guardParams(out.ops, (s) => keepKnownUrls(s, knownUrls)).map((o) =>
    typeof o.params?.text === 'string' && MESSAGE_ACTIONS.has(o.action)
      ? { ...o, params: { ...o.params, text: forClient(o.params.text) } }
      : o,
  )
  switch (out.intent) {
    case 'answer':
      await say(safe(out.text ?? ''))
      return
    case 'platform_only':
      // (P22): el enlace del panel solo cuando son campos de apartamentos que no se cambian por
      // aquí; un «eso no lo hago» (un poema, el clima) no lleva un enlace a /propiedades.
      // (campaña B19): a quien SOLO CONSULTA nunca se le ofrecen cambios, así que el modelo
      // contesta «eso se cambia en la plataforma» y la persona no sabe que es por su nivel: se dice.
      await say(
        `${safe(out.text ?? 'Eso se cambia en la plataforma.')}${member.canEdit ? '' : `\n${READ_ONLY_NOTE}`}${out.rejected_fields?.length ? `\n${panelLink}` : ''}`,
      )
      return
    case 'show_property': {
      const id = out.property ? context.refs.P.get(out.property) : undefined
      const p = id ? await scope.db.read((tx) => repo.findById(tx, id)) : null
      const ownerName = member.canEdit
        ? ([...context.refs.O.values()].find((o) => o.id === p?.ownerId)?.name ?? null)
        : undefined
      await say(
        p
          ? fichaText(p, { owner: ownerName, link: publicationLine(fichaLink, p) })
          : 'No encontré ese apartamento.',
      )
      return
    }
    case 'show_photos':
      {
        const id = out.property ? context.refs.P.get(out.property) : undefined
        const p = id ? await scope.db.read((tx) => repo.findById(tx, id)) : null
        const link = p ? fichaLink(p) : null
        // «todas» pregunta primero (showPhotos la envía con `say` y devuelve '').
        const shown = await showPhotos(ctx, out.property ?? '', job.replyTo, {
          photos: out.photos ?? [],
          text,
          link: link ? `🔗 Galería: ${link}` : null,
          say: (body) => say(body),
        })
        if (shown) await say(shown)
      }
      return
    case 'improve_message':
      if (out.lead && member.canEdit) {
        const op = {
          action: 'send_message',
          params: { lead: out.lead, text: forClient(out.text ?? '') },
        }
        await proposeOps(ctx, [op], [], say)
      } else await say(`Así quedaría:\n\n${forClient(out.text ?? '')}`)
      return
    case 'query':
    case 'actions':
      // consultas al momento; cambios propuestos (solo con nivel de cambios). con
      // varias preguntas, lo que la IA contestó con los datos (p. ej. un precio) va antes de las
      // consultas (que siempre arma el servidor).
      await handleAiOps(ctx, ops, out.rejected_fields, say, out.skipped_ops ?? 0, {
        intro: out.intent === 'query' && out.text ? safe(out.text) : null,
      })
  }
}
