import { randomUUID } from 'node:crypto'
import { COPILOT_PROPOSAL_MINUTES } from '@inmobiliaria/contracts'
import * as repo from '../../properties/repo'
import { loadConfirmConfig } from '../confirm-emojis'
import { CONFIRM_HINT, propertyName } from '../format'
import { sheetsKey } from '../image-retention'
import { type ProposalPayload, saveProposal, setSummaryMessage } from '../proposals'
import { recordSentPhoto } from '../store'
import { fail, part } from './image-gen'
import { loadImagesConfig, readImage } from './image-store'
import { loadProperty } from './property'
import { type ActionCtx, type ActionDef, type QueryDef, refuse } from './types'

/*
 * «MÁNDAME TODAS LAS FOTOS» y el MOSAICO numerado (COPILOTO.md §10.7).
 *
 * Todas: primero «Son 36 fotos. ¿Te las mando?» (propuesta `send_photos`, sin cambios en nada) y,
 * con el SÍ o el 👍 de la misma persona, las fotos JUNTAS: Evolution 2.3 y la API de Meta NO tienen
 * mensaje de álbum (Evolution: un archivo por `/message/sendMedia`; Meta: una imagen por mensaje),
 * así que van CONSECUTIVAS, rápidas y SIN TEXTO entre ellas, con el pie solo en la primera («36
 * fotos del Mirador»): WhatsApp agrupa las imágenes seguidas en un bloque de galería. Tope por
 * respuesta configurable (`sendMax`, 40) y una pausa corta entre envíos (salud de la línea).
 *
 * Mosaico: una sola imagen con todas las miniaturas NUMERADAS por su posición en la galería (1 =
 * portada), hecha en nuestro servidor (Pillow, sin IA ni costo); también en PDF (una foto por página).
 */

/** Pausa entre fotos consecutivas: rápido (WhatsApp las agrupa) pero sin ráfaga. */
export const SEND_PAUSE_MS = 350

/** Pregunta antes de mandar muchas; deja la propuesta pendiente (la confirma su SÍ o su 👍). */
export async function askSendAll(
  ctx: ActionCtx,
  p: { id: string; title: string; propertyCode: string | null; images: string[] },
  say: (text: string) => Promise<string | null>,
  link: string | null,
): Promise<void> {
  const config = await loadImagesConfig(ctx.deps, ctx.scope.auth.tenant.id)
  const total = p.images.length
  const count = Math.min(total, config.sendMax)
  const payload: ProposalPayload = {
    ops: [
      {
        kind: 'send_photos',
        payload: { propertyId: p.id, count },
        summary: [`📷 Enviar ${count} fotos de ${propertyName(p)} juntas`],
      },
    ],
    ai: [],
    summary: `Son ${total} fotos de ${propertyName(p)}.`,
    requestId: ctx.requestId ?? null,
  }
  const row = await saveProposal(ctx.deps, {
    tenantId: ctx.scope.auth.tenant.id,
    chat: ctx.chat.chat,
    targetId: ctx.chat.target?.id ?? null,
    memberId: ctx.member.id,
    payload,
    now: ctx.now,
  })
  const emojis = await loadConfirmConfig(ctx.deps, ctx.scope.auth.tenant.id)
  const over =
    total > count
      ? ` Te mando las primeras ${count} (tope por envío); las demás, pídemelas por número.`
      : ''
  const text = [
    `Son ${total} fotos de ${propertyName(p)}. ¿Te las mando? Llegan juntas, en un solo bloque.${over}`,
    link ?? '',
    CONFIRM_HINT(COPILOT_PROPOSAL_MINUTES, ctx.chat.group, emojis),
  ]
    .filter(Boolean)
    .join('\n\n')
  const id = await say(text)
  await setSummaryMessage(ctx.deps, row.id, id)
}

export const sendPhotosAction: ActionDef = {
  kind: 'send_photos',
  // No se le ofrece a la IA: la propone el servidor desde «muéstrame las fotos» con «todas».
  internal: true,
  readOnly: true,
  description: 'Enviar todas las fotos de un apartamento juntas (lo propone el sistema).',
  params: '{}',
  prepare: async () => refuse('Pídeme «mándame todas las fotos del …».', 'not_supported'),
  async execute(ctx, payload) {
    const p = await ctx.scope.db.read((tx) => repo.findById(tx, String(payload.propertyId)))
    if (!p) return '⚠️ No encontré el apartamento.'
    const list = p.images.slice(0, Number(payload.count) || p.images.length)
    let sent = 0
    for (const [i, url] of list.entries()) {
      // Pie SOLO en la primera: sin texto entre fotos, WhatsApp las muestra como un bloque.
      const caption = i === 0 ? `${list.length} fotos de ${p.title}` : undefined
      try {
        const out = await ctx.channel.provider.sendMedia(ctx.replyTo ?? '', {
          url,
          type: 'image',
          ...(caption ? { caption } : {}),
        })
        sent++
        await recordSentPhoto(ctx.deps, ctx.channel, {
          tenantId: ctx.scope.auth.tenant.id,
          chat: ctx.chat,
          member: ctx.member,
          messageId: out.messageId ?? null,
          photo: { type: 'image', url, caption: caption ?? `Foto ${i + 1}`, propertyId: p.id },
        }).catch(() => null)
      } catch {
        // Una que no sale no frena las demás; se dice abajo.
      }
      if (i < list.length - 1) await ctx.deps.integrations.sleep(SEND_PAUSE_MS)
    }
    const failed = sent < list.length ? ` (${list.length - sent} no salieron)` : ''
    return `Listo: te mandé ${sent} fotos de ${propertyName(p)}${failed}. ¿Quieres el mosaico numerado para elegir? Dime «mándame el mosaico».`
  },
}

export const photoSheetQuery: QueryDef = {
  kind: 'photo_sheet',
  level: 'query',
  description:
    'MOSAICO numerado (una sola imagen con todas las fotos de un apartamento y su número; 1 = portada) o un PDF con todas las fotos, para elegir o reenviar. Sin costo.',
  params: '{"property": "P1", "format": "mosaic|pdf"}',
  async run(ctx, params) {
    const p = await loadProperty(ctx, params.property, params.property_id)
    if (!p) return fail('¿De cuál apartamento hago el mosaico?', 'not_found')
    if (!p.images.length) return fail(`${propertyName(p)} no tiene fotos todavía.`)
    const ai = ctx.deps.integrations.ai.images
    if (!ai)
      return fail('No pude armar el mosaico ahora. Inténtalo en unos minutos.', 'ai_unavailable')
    const tenantId = ctx.scope.auth.tenant.id
    const config = await loadImagesConfig(ctx.deps, tenantId)
    const photos = []
    for (const [i, url] of p.images.slice(0, config.sendMax).entries()) {
      const pic = await readImage(ctx.deps, tenantId, url)
      if (pic) photos.push({ ...part(pic), position: i + 1 })
    }
    const pdf = params.format === 'pdf'
    const out = await ai
      .contactSheet({ photos, title: p.title, format: pdf ? 'pdf' : 'mosaic' })
      .catch(() => null)
    if (!out)
      return fail('No pude armar el mosaico ahora. Inténtalo en unos minutos.', 'ai_unavailable')
    const key = sheetsKey(
      tenantId,
      ctx.deps.integrations.clock.now(),
      `mosaico-${randomUUID()}.${pdf ? 'pdf' : 'jpg'}`,
    )
    await ctx.deps.storage.put(
      key,
      new Uint8Array(Buffer.from(out.data_base64, 'base64')),
      out.mime_type,
    )
    const caption = `${pdf ? 'Fotos' : 'Mosaico'} de ${p.title}: ${photos.length} fotos (1 = portada)`
    await ctx.channel.provider.sendMedia(ctx.replyTo ?? '', {
      url: ctx.deps.storage.urlFor(key),
      type: pdf ? 'document' : 'image',
      caption,
      mimeType: out.mime_type,
      ...(pdf ? { filename: `fotos-${p.title.replace(/[^\p{L}\p{N}]+/gu, '-')}.pdf` } : {}),
    })
    const text = pdf
      ? `Te mandé el PDF con las ${photos.length} fotos de ${propertyName(p)}.`
      : `Te mandé el mosaico de ${propertyName(p)}: cada miniatura tiene el número de la foto (1 = portada). Dime «retoca la 7» o «muéstrame la 12».`
    return { ok: true, text, log: text }
  },
}
