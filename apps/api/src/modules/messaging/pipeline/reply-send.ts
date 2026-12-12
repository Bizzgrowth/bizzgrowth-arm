import type { AssistantMenusConfig } from '@inmobiliaria/contracts'
import { and, eq, sql } from 'drizzle-orm'
import { conversationContext, messages } from '../../../db/schema'
import type { AgentRunResult } from '../../../integrations/ai/client'
import { JOB_NAMES } from '../../../integrations/runtime'
import type { OutboundMedia } from '../../../integrations/whatsapp'
import { publicPropertyUrl } from '../../../lib/public-urls'
import { getPublishedAssistantConfig } from '../../assistant/runtime'
import { recordBotAlbum } from '../../inbox-messages/bot-album'
import { planWhatsappVideos } from '../../property-media/whatsapp'
import { deliverVoiceReply } from '../../voice/deliver'
import type { ResolvedChannel } from '../../whatsapp/channels'
import { maybeSummarize, saveProfile } from '../memory'
import { endsWithQuestion } from '../menus/dedupe'
import { type MenuFromAi, menuFromAi } from '../menus/from-ai'
import { deliverMenu } from '../menus/send'
import { sendAlbum } from '../outbound'
import { availablePropertyIds } from '../property-availability'
import { botCtx, logStep } from '../store'
import { deliverText, safeOutgoingMedia } from './delivery'
import { albumCaption, type MediaBatch, planAssistantMedia } from './media-batch'
import { createdAtOf, extensionOf, type PipelineDeps, type PropertyMedia, replyKey } from './shared'
import { type LastSearch, type Turn, validShownList } from './turn'
import { replyWindow } from './wait'

// Final del turno de respuesta: envío del texto (uno solo) y, el tramo de fotos/videos
// ELEGIDOS de una sola propiedad como álbum (un pie en la primera), y persistencia del contexto, la
// memoria y la siguiente respuesta si llegaron más mensajes.

interface SendInput extends Turn {
  result: AgentRunResult
  shownMap: Record<string, string>
  lastSearch: LastSearch
  catalogBase: string
  /** salió una parte y faltan más: «escribiendo…» otra vez entre una y otra. */
  between?: () => void
  /** menús de opciones de la inmobiliaria (los lee el turno). */
  menus: AssistantMenusConfig
}

/** Respuesta normal: un texto + el tramo de fotos/videos elegidos de UNA propiedad. */
export async function sendReplyParts(
  deps: PipelineDeps,
  channel: ResolvedChannel,
  a: SendInput,
): Promise<{ allOk: boolean; sentKeys: string[]; blockedMedia: AgentRunResult['media'] }> {
  const { job, conv, lead, info, result, shownMap, lastSearch, catalogBase } = a
  const { tenantId } = job
  const requests = result.media.filter((m) => m.property_id)
  // Solo media de propiedades `active` AHORA (defensa aunque la IA la haya devuelto).
  const available = await deps.data.withTenant(botCtx(tenantId), (tx) =>
    availablePropertyIds(
      tx,
      tenantId,
      requests.map((m) => m.property_id),
    ),
  )
  const blockedMedia = requests.filter((m) => !available.has(m.property_id))
  if (blockedMedia.length) {
    deps.logger.warn(
      { tenantId, propertyIds: blockedMedia.map((m) => m.property_id) },
      'media de propiedades no disponibles descartada antes de enviar',
    )
    await logStep(deps, {
      tenantId,
      phone: job.phone,
      leadId: lead.id,
      step: 'send_media',
      status: 'blocked',
      details: {
        reason: 'property_not_available',
        property_ids: [...new Set(blockedMedia.map((m) => m.property_id))],
      },
    })
  }
  // la API elige el tramo (selección de la base, sin repetir, con el tope del nodo Búsqueda).
  const search = (await getPublishedAssistantConfig(deps.data, tenantId)).config.nodes.search
  const caps = { perProperty: search.media_per_property, perTurn: search.media_per_turn }
  const plan = await deps.data.withTenant(botCtx(tenantId), (tx) =>
    planAssistantMedia(tx, {
      tenantId,
      requests,
      available,
      sent: shownMap,
      caps,
      listing: isNewListing(result, lastSearch),
    }),
  )
  if (!plan.batch && plan.skipped !== 'none') {
    await logStep(deps, {
      tenantId,
      phone: job.phone,
      leadId: lead.id,
      step: 'send_media',
      status: 'skipped',
      details: {
        reason: SKIP_REASONS[plan.skipped],
        property_ids: plan.propertyIds,
        per_property: caps.perProperty,
        per_turn: caps.perTurn,
      },
    })
  }
  const fichaUrl = (id: string) => publicPropertyUrl(catalogBase, info.slug, id)
  const { album, videoLinks } = plan.batch
    ? await buildAlbum(deps, channel, {
        tenantId,
        phone: job.phone,
        leadId: lead.id,
        batch: plan.batch,
        caption: albumCaption(plan.batch, fichaUrl(plan.batch.propertyId)),
      })
    : { album: [], videoLinks: [] }

  const tokens = (result.usage?.tokens_in ?? 0) + (result.usage?.tokens_out ?? 0)
  const replyText = result.reply_text.trim()
  const sendText = (text: string) =>
    deliverText(deps, channel, {
      tenantId,
      leadId: lead.id,
      conversationId: conv.id,
      phone: job.phone,
      to: job.replyTo,
      text,
      tokens,
    })
  // menú de opciones pedido por la IA (con los textos de ESTA inmobiliaria). Sin fotos va
  // en el mismo mensaje; con fotos o videos sale DESPUÉS de ellos con su introducción.
  const menu = menuFromAi(a.menus, result.quick_replies, {
    body: replyText,
    listedIds: result.context_update?.shown_list?.ids,
  })
  const withMedia = album.length > 0 || videoLinks.length > 0
  const sendMenu = (m: MenuFromAi, body: string) =>
    deliverMenu(deps, channel, {
      tenantId,
      leadId: lead.id,
      conversationId: conv.id,
      phone: job.phone,
      to: job.replyTo,
      menu: { ...m.menu, body },
      intro: m.intro,
      text: body === m.intro ? '' : replyText,
      replyText,
      source: m.case,
      config: a.menus,
      tokens,
    })
  // a veces la respuesta sale como nota de voz (ElevenLabs); lo que no se puede hablar, o si
  // la voz falla, sale por texto: el cliente nunca se queda sin respuesta. Con menú en el mismo
  // mensaje, siempre texto (las opciones se leen y se pulsan).
  const res =
    menu && !withMedia
      ? await sendMenu(menu, menu.menu.body)
      : ((await deliverVoiceReply(
          deps,
          channel,
          {
            tenantId,
            leadId: lead.id,
            conversationId: conv.id,
            phone: job.phone,
            to: job.replyTo,
            text: replyText,
            tokens,
          },
          sendText,
        )) ?? (await sendText(replyText)))
  let allOk = res.ok
  let mediaSent = 0
  if (res.ok && (album.length || videoLinks.length)) a.between?.()
  if (res.ok && album.length) {
    // Formatos que el canal no acepta (Instagram: imágenes solo PNG/JPEG) ni se intentan.
    const formats = channel.provider.capabilities.imageFormats
    const accepted = formats
      ? album.filter((m) => m.type !== 'image' || formats.includes(extensionOf(m.url)))
      : album
    // El pie va en el primero que SALE (si el primero no se acepta, lo lleva el siguiente).
    const caption = album[0]?.caption
    const burst = accepted.map((m, i) => ({ ...m, caption: i === 0 ? caption : undefined }))
    // las fotos/videos enviados quedan en la conversación (la Bandeja los agrupa);     // cada uno apenas sale, con su id, para reconocer su eco del celular como propio.
    const record = (item: OutboundMedia, messageId: string | null) =>
      recordBotAlbum(deps, {
        tenantId,
        conversationId: conv.id,
        leadId: lead.id,
        channelId: channel.row.id,
        items: [{ item, messageId }],
      })
    mediaSent = burst.length ? await sendAlbum(deps, channel, job.replyTo, burst, record) : 0
    // Instagram/Messenger rechazan algunos formatos o URLs: si no salieron todas, el enlace.
    if (mediaSent < album.length && channel.provider.capabilities.messagingWindow && plan.batch) {
      await deliverText(deps, channel, {
        tenantId,
        leadId: lead.id,
        conversationId: conv.id,
        phone: job.phone,
        to: job.replyTo,
        text: `📷 Mira las fotos aquí:\n${fichaUrl(plan.batch.propertyId)}`,
        tokens: 0,
      })
    }
  }
  if (res.ok && videoLinks.length) {
    if (album.length) a.between?.()
    const linkRes = await deliverText(deps, channel, {
      tenantId,
      leadId: lead.id,
      conversationId: conv.id,
      phone: job.phone,
      to: job.replyTo,
      text:
        videoLinks.length === 1
          ? `🎬 Mira el video aquí: ${videoLinks[0]}`
          : `🎬 Mira los videos aquí:\n${videoLinks.join('\n')}`,
      tokens: 0,
    })
    if (!linkRes.ok) allOk = false
  }
  // Ficha que ya cierra con su pregunta («¿Qué día te gustaría
  // verlo?») + fotos + «¿Qué te gustaría hacer? 1. Agendar 2. Asesor» = dos preguntas y un mensaje
  // de más. Si el texto ya pregunta, el menú no sale después de las fotos.
  if (res.ok && menu && withMedia && !endsWithQuestion(replyText)) {
    a.between?.()
    const menuRes = await sendMenu(menu, menu.intro)
    if (!menuRes.ok) allOk = false
  }
  await logStep(deps, {
    tenantId,
    phone: job.phone,
    leadId: lead.id,
    step: 'send_whatsapp',
    status: allOk ? 'ok' : 'error',
    details: {
      parts: 1,
      media_sent: mediaSent,
      ...(menu ? { menu: menu.case, menu_options: menu.menu.options.length } : {}),
      ...(plan.batch
        ? {
            media_property_id: plan.batch.propertyId,
            media_from: plan.batch.from,
            media_total: plan.batch.total,
            media_remaining: plan.batch.remaining,
            media_selected: plan.batch.selected,
          }
        : {}),
    },
  })
  const sentKeys = allOk && plan.batch ? plan.batch.items.map((m) => m.key) : []
  return { allOk, sentKeys, blockedMedia }
}

const SKIP_REASONS = {
  listing: 'listing',
  cap: 'media_cap',
  all_sent: 'all_sent',
} as const

/** el turno presenta un LISTADO nuevo (2+ inmuebles numerados): nunca lleva fotos. */
export function isNewListing(result: AgentRunResult, last: LastSearch): boolean {
  const next = result.context_update?.shown_list
  if (!next || next.ids.length < 2) return false
  const prev = last.shown_list
  return !prev || prev.at !== next.at || prev.ids.join() !== next.ids.join()
}

/**
 * El tramo como ráfaga para el proveedor, en orden: fotos tal cual; videos en su versión para
 * WhatsApp (o el enlace, si no cabe); SEC-06 y JPEG para Instagram (`safeOutgoingMedia`). El pie
 * va SOLO en el primer archivo (un álbum, no un texto repetido por foto).
 */
async function buildAlbum(
  deps: PipelineDeps,
  channel: ResolvedChannel,
  a: { tenantId: string; phone: string; leadId: string; batch: MediaBatch; caption: string },
): Promise<{ album: OutboundMedia[]; videoLinks: string[] }> {
  const videoLinks: string[] = []
  const planned: PropertyMedia[] = await deps.data.withTenant(botCtx(a.tenantId), async (tx) => {
    const out: PropertyMedia[] = []
    for (const m of a.batch.items) {
      if (m.type !== 'video') {
        out.push({ property_id: a.batch.propertyId, urls: [m.url], type: 'image' })
        continue
      }
      const v = await planWhatsappVideos(
        tx,
        deps.storage,
        a.tenantId,
        [m.url],
        deps.integrations.absoluteUrl,
      )
      videoLinks.push(...v.links)
      if (v.send.length) out.push({ property_id: a.batch.propertyId, urls: v.send, type: 'video' })
    }
    return out
  })
  const deliverable = await safeOutgoingMedia(deps, channel, {
    tenantId: a.tenantId,
    phone: a.phone,
    leadId: a.leadId,
    media: planned,
  })
  const album = deliverable.flatMap((m) => m.urls.map((url) => ({ url, type: m.type })))
  return {
    album: album.map((m, i) => (i === 0 ? { ...m, caption: a.caption } : m)),
    videoLinks,
  }
}

interface FinishInput extends Turn {
  result: AgentRunResult
  shownMap: Record<string, string>
  lastSearch: LastSearch
  allOk: boolean
  /** claves por archivo de lo que salió en este turno (`assistantMediaKey`). */
  sentKeys: string[]
  blockedMedia: AgentRunResult['media']
}

/** Contexto persistido, resumen de memoria y nueva respuesta si llegaron mensajes mientras tanto. */
export async function finishTurn(deps: PipelineDeps, a: FinishInput): Promise<void> {
  const { job, now, conv, lead, info, lastPending, result, shownMap, lastSearch } = a
  const { sentKeys, blockedMedia } = a
  const { tenantId } = job
  // Contexto persistido (reemplaza al context_store en memoria del bot v1).
  const update = result.context_update
  const nextMediaSent: Record<string, string> = { ...shownMap }
  // Lo descartado por no disponible no cuenta como enviado (si vuelve a estar activa, se envía).
  const blockedIds = new Set(blockedMedia.map((m) => m.property_id))
  for (const k of update?.media_sent ?? []) {
    if (!blockedIds.has(k.split(':')[0] ?? k)) nextMediaSent[k] ??= now.toISOString()
  }
  for (const k of sentKeys) nextMediaSent[k] ??= now.toISOString()
  await deps.data.withTenant(botCtx(tenantId), async (tx) => {
    if (result.memory_update?.profile) {
      await saveProfile(tx, tenantId, lead.id, result.memory_update.profile)
    }
    await tx
      .update(conversationContext)
      .set({
        lastProcessedAt: createdAtOf(lastPending.id),
        updatedAt: now,
        mediaSent: nextMediaSent,
        ...(update?.shown_property_ids
          ? {
              shownPropertyIds: update.shown_property_ids.filter((id) =>
                /^[0-9a-f-]{36}$/i.test(id),
              ),
            }
          : {}),
        ...(update?.shown_properties || update?.shown_list
          ? {
              lastSearch: {
                ...lastSearch,
                ...(update.shown_properties ? { shown_properties: update.shown_properties } : {}),
                // el listado numerado se guarda para resolver "el 3" en el siguiente turno.
                ...(update.shown_list !== undefined
                  ? { shown_list: validShownList(update.shown_list) }
                  : {}),
              },
            }
          : {}),
      })
      .where(eq(conversationContext.conversationId, conv.id))
  })

  // Memoria: resume lo que salió de la ventana (no bloquea al cliente: ya se le respondió).
  await maybeSummarize(deps, {
    tenantId,
    leadId: lead.id,
    phone: job.phone,
    tenantName: info.name,
    timezone: info.settings.timezone,
  })

  // Mensajes que llegaron mientras se respondía → nueva respuesta.
  const [newer] = await deps.data.withTenant(botCtx(tenantId), (tx) =>
    tx
      .select({ id: messages.id })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conv.id),
          eq(messages.role, 'user'),
          sql`${messages.createdAt} > ${createdAtOf(lastPending.id)}`,
        ),
      )
      .limit(1),
  )
  if (newer) {
    // lo nuevo lo escribió el cliente: es un turno normal (no «al devolver el control»).
    const { origin: _origin, ...next } = job
    await deps.integrations.queue.send(
      JOB_NAMES.reply,
      { ...next },
      {
        startAfterSeconds: (await replyWindow(deps, tenantId)).minSeconds,
        singletonKey: replyKey(tenantId, job.phone, job.channelType),
      },
    )
  }
}
