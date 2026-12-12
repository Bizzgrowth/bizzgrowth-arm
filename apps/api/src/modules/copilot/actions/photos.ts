import { PROPERTY_MAX_IMAGES } from '@inmobiliaria/contracts'
import { copilotMedia } from '../../../db/schema'
import { assertStorageQuota } from '../../billing/guard'
import { uploadSimple } from '../../property-media/service'
import { describeError, reportFailure } from '../errors'
import { propertyName } from '../format'
import { type MediaRef, recordSentPhoto } from '../store'
import { askSendAll } from './photos-send'
import { loadProperty, NEW_PROPERTY } from './property'
import { propertyGuard } from './property-guard'
import { type ActionCtx, type ActionDef, type Prepared, refuse } from './types'

/*
 * FOTOS por WhatsApp. Las imágenes que manda una persona autorizada (con el pedido o en el
 * álbum de los 2 minutos anteriores) se guardan en la propuesta SOLO como referencia de WhatsApp;
 * al confirmar se descargan del proveedor (como la Bandeja) y entran por el MISMO camino que una
 * subida del panel (`uploadSimple`: firma real, tamaños, procesamiento y moderación). Ver, quitar,
 * ordenar y elegir portada trabajan sobre la lista de fotos del apartamento (1 = portada).
 */

/** Máximo de fotos por respuesta: nunca una ráfaga. */
export const COPILOT_SHOW_PHOTOS_MAX = 3
/** «todas las fotos» (con la pregunta previa y el SÍ: photos-send.ts). */
const ALL_PHOTOS = /(^|[^\p{L}])todas(\s+las\s+fotos)?($|[^\p{L}])/iu

const positions = (v: unknown): number[] =>
  (Array.isArray(v) ? v : [v]).map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0)

export const addPhotos: ActionDef = {
  kind: 'add_photos',
  description:
    'Agregar las fotos que la persona envió (en este mensaje o justo antes) a un apartamento: al final, reemplazando todas, o solo las primeras N; cover_first = la primera nueva queda de portada.',
  params:
    '{"property": "P1" | "NEW", "mode": "append" | "replace", "cover_first": false, "only_first": null}',
  async prepare(ctx, params): Promise<Prepared> {
    const isNew = params.property === NEW_PROPERTY
    const p = isNew ? null : await loadProperty(ctx, params.property, params.property_id)
    if (!isNew && !p) return refuse('¿A cuál apartamento le agrego las fotos?', 'not_found')
    const ask = p && (await propertyGuard(ctx, p, 'add_photos', params))
    if (ask) return ask
    const onlyFirst = Number(params.only_first)
    const media =
      Number.isInteger(onlyFirst) && onlyFirst > 0 ? ctx.media.slice(0, onlyFirst) : ctx.media
    if (!media.length) {
      return refuse(
        'No me llegaron fotos. Envíalas en este chat (o en los 2 minutos antes) y me dices a qué apartamento van.',
      )
    }
    const replace = params.mode === 'replace'
    const current = p?.images.length ?? 0
    const total = (replace ? 0 : current) + media.length
    if (total > PROPERTY_MAX_IMAGES) {
      return refuse(
        `Una publicación admite máximo ${PROPERTY_MAX_IMAGES} fotos (quedarían ${total}).`,
      )
    }
    const cover = params.cover_first === true
    const where = p ? propertyName(p) : 'la publicación nueva'
    const what =
      replace && current
        ? `reemplazar las ${current} actuales por ${media.length}`
        : `agregar ${media.length} al final`
    return {
      ok: true,
      op: {
        kind: 'add_photos',
        payload: { propertyId: p?.id ?? NEW_PROPERTY, media, replace, cover },
        summary: [
          `📷 Fotos de ${where}: ${what}${cover ? ' (la primera nueva queda de portada)' : ''}`,
        ],
      },
    }
  },
  execute: async () => '',
}

export const removePhotos: ActionDef = {
  kind: 'remove_photos',
  description:
    'Quitar fotos de un apartamento por su número (el de «muéstrame las fotos»; 1 = portada).',
  params: '{"property": "P1", "positions": [3]}',
  async prepare(ctx, params): Promise<Prepared> {
    const p = await loadProperty(ctx, params.property, params.property_id)
    if (!p) return refuse('¿De cuál apartamento quito las fotos?', 'not_found')
    const ask = await propertyGuard(ctx, p, 'remove_photos', params)
    if (ask) return ask
    const list = positions(params.positions)
    if (!list.length || list.some((n) => n > p.images.length)) {
      return refuse(
        `${propertyName(p)} tiene ${p.images.length} fotos: dime cuál(es) quitar por su número.`,
      )
    }
    return {
      ok: true,
      op: {
        kind: 'remove_photos',
        // Auditoría M3: las fotos que la persona VIO (si cambian antes del SÍ, no se toca nada).
        payload: {
          propertyId: p.id,
          positions: [...new Set(list)],
          urls: [...new Set(list)].map((n) => p.images[n - 1]),
        },
        summary: [`🗑️ Fotos de ${propertyName(p)}: quitar la(s) número ${list.join(', ')}`],
      },
    }
  },
  execute: async () => '',
}

export const setCover: ActionDef = {
  kind: 'set_cover',
  description:
    'Ordenar las fotos de un apartamento: position = la que pasa a portada (1), u order = los números en el orden nuevo (las que no nombre quedan después, en su orden).',
  params: '{"property": "P1", "position": 2} o {"property": "P1", "order": [3, 1, 2]}',
  async prepare(ctx, params): Promise<Prepared> {
    const p = await loadProperty(ctx, params.property, params.property_id)
    if (!p) return refuse('¿De cuál apartamento ordeno las fotos?', 'not_found')
    const ask = await propertyGuard(ctx, p, 'set_cover', params)
    if (ask) return ask
    const order = [...new Set(positions(params.order ?? params.position))]
    if (!order.length || order.some((n) => n > p.images.length)) {
      return refuse(
        `${propertyName(p)} tiene ${p.images.length} fotos: dime los números (el de «muéstrame las fotos»).`,
      )
    }
    const text =
      order.length === 1
        ? `⭐ Portada de ${propertyName(p)}: la foto número ${order[0]}`
        : `🔀 Fotos de ${propertyName(p)} en este orden: ${order.join(', ')} (las demás, después)`
    return {
      ok: true,
      op: {
        kind: 'set_cover',
        payload: { propertyId: p.id, order, urls: order.map((n) => p.images[n - 1]) },
        summary: [text],
      },
    }
  },
  execute: async () => '',
}

/**
 * Números de foto pedidos en el texto: «la 37», «la 2 y la 5», «la última», «la portada». Se
 * ignoran los que no son de una foto (el 101 del nombre del apartamento, fuera de rango).
 */
export function photoNumbersFromText(text: string, total: number, title: string): number[] {
  const t = text.toLowerCase()
  const out = new Set<number>()
  // `\b` de JavaScript no considera la «ú» una letra: límite de palabra con clases Unicode.
  if (/(^|[^\p{L}])[uú]ltima($|[^\p{L}])/u.test(t)) out.add(total)
  if (/(^|[^\p{L}])(portada|primera)($|[^\p{L}])/u.test(t)) out.add(1)
  const inTitle = new Set((title.match(/\d+/g) ?? []).map(Number))
  for (const m of t.matchAll(/\b(\d{1,3})\b/g)) {
    const n = Number(m[1])
    if (n >= 1 && n <= total && !inTitle.has(n)) out.add(n)
  }
  return [...out].sort((x, y) => x - y)
}

/**
 * «¿Qué fotos tiene el 406?» (consulta, sin confirmación). Sin números: UN solo mensaje con el
 * total, la portada y el enlace de la galería.
 * Con números («la 37», «la última», o los que indique la IA): solo esas, como máximo
 * `COPILOT_SHOW_PHOTOS_MAX`, cada una con su número.
 */
export async function showPhotos(
  ctx: ActionCtx,
  ref: string,
  to: string,
  a: {
    photos?: number[]
    text?: string
    link?: string | null
    /** para preguntar «¿te las mando todas?» y ligar el SÍ a esa pregunta. */
    say?: (text: string) => Promise<string | null>
  } = {},
): Promise<string> {
  const p = await loadProperty(ctx, ref)
  if (!p) return 'No encontré ese apartamento.'
  const total = p.images.length
  if (!total) return `${propertyName(p)} no tiene fotos todavía.`
  // «mándame TODAS las fotos» = primero la pregunta (con el SÍ llegan juntas, photos-send.ts).
  if (a.say && total > 1 && ALL_PHOTOS.test(a.text ?? '')) {
    await askSendAll(ctx, p, a.say, a.link ?? null)
    return ''
  }
  const fromAi = (a.photos ?? []).filter((n) => Number.isInteger(n) && n >= 1 && n <= total)
  const wanted = fromAi.length ? fromAi : photoNumbersFromText(a.text ?? '', total, p.title)
  if (!wanted.length) {
    return [
      `${propertyName(p)} tiene ${total} fotos (la 1 es la portada).`,
      a.link ?? '',
      'Si quieres ver alguna, dime su número: «muéstrame la 3» o «la última».',
    ]
      .filter(Boolean)
      .join('\n')
  }
  const list = wanted.slice(0, COPILOT_SHOW_PHOTOS_MAX)
  const sentNums: number[] = []
  const failedNums: number[] = []
  for (const n of list) {
    const url = p.images[n - 1]
    if (!url) continue
    const caption = `Foto ${n} de ${total}${n === 1 ? ' (portada)' : ''} · ${p.title}`
    try {
      const out = await ctx.channel.provider.sendMedia(to, { url, type: 'image', caption })
      sentNums.push(n)
      // la foto enviada queda en el hilo (la Bandeja › Copiloto la muestra).
      await recordSentPhoto(ctx.deps, ctx.channel, {
        tenantId: ctx.scope.auth.tenant.id,
        chat: ctx.chat,
        member: ctx.member,
        messageId: out.messageId ?? null,
        photo: { type: 'image', url, caption, propertyId: p.id },
      }).catch(() => null)
    } catch {
      // Una foto que no sale no frena las demás; se avisa abajo.
      failedNums.push(n)
    }
  }
  return sentPhotosText(sentNums, failedNums, total, wanted.length - list.length)
}

/** «la 1 (portada)», «la 36 (la última)», «la 5». */
const photoLabel = (n: number, total: number) =>
  `la ${n}${n === 1 ? ' (portada)' : n === total ? ' (la última)' : ''}`

const joinY = (items: string[]) =>
  items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} y ${items.at(-1)}`

/**
 * Frase tras enviar fotos, natural y sin códigos internos: «Te mandé la 1 (portada) y la 36
 * (la última) de 36.» `rest` = cuántas pedidas quedaron sin enviar por el máximo por respuesta.
 */
export function sentPhotosText(sent: number[], failed: number[], total: number, rest = 0): string {
  const parts: string[] = []
  if (sent.length) {
    parts.push(`Te mandé ${joinY(sent.map((n) => photoLabel(n, total)))} de ${total}.`)
  } else {
    parts.push('No pude enviar las fotos.')
  }
  if (sent.length && failed.length) {
    parts.push(
      `${failed.length === 1 ? 'No se pudo enviar' : 'No se pudieron enviar'} ${joinY(failed.map((n) => photoLabel(n, total)))}.`,
    )
  }
  if (rest > 0) {
    parts.push(`Son máximo ${COPILOT_SHOW_PHOTOS_MAX} por respuesta; pídeme las demás por número.`)
  }
  return parts.join(' ')
}

/**
 * Descarga las fotos del proveedor y las sube como en el panel. Devuelve las URL nuevas y, si
 * alguna falló, qué pasó con cada una (descarga de WhatsApp o rechazo del sistema), ya registrado
 * con su código (errors.ts).
 */
export async function uploadPhotos(
  ctx: ActionCtx,
  media: MediaRef[],
  propertyTitle: string,
): Promise<{ urls: string[]; problems: string[] }> {
  const urls: string[] = []
  const problems: string[] = []
  const tenantId = ctx.scope.auth.tenant.id
  for (const [i, m] of media.entries()) {
    let file: { data: Uint8Array; mimeType: string }
    try {
      file = await ctx.channel.provider.downloadMedia({ id: m.id, mimeType: m.mime })
    } catch (err) {
      await reportFailure(
        ctx.deps,
        tenantId,
        { code: 'photo_download_failed', message: '' },
        { photo: i + 1 },
        err,
      )
      problems.push(`La foto ${i + 1} no se pudo descargar de WhatsApp (reenvíala).`)
      continue
    }
    try {
      const ext = file.mimeType.split('/')[1]?.replace('jpeg', 'jpg') ?? 'jpg'
      const name = m.filename || `whatsapp-${i + 1}.${ext}`
      // Auditoría M7: la cuota de almacenamiento del plan, como la subida del panel.
      await assertStorageQuota(ctx.deps, ctx.scope, file.data.byteLength)
      const up = await uploadSimple(
        ctx.deps,
        ctx.scope,
        new File([file.data], name, { type: file.mimeType }),
        'image',
      )
      urls.push(up.url)
      const mediaId = up.media?.id
      if (!mediaId) continue
      // Para avisarle si la moderación (que corre después) la marca como inadecuada.
      await ctx.deps.data.withSystem((tx) =>
        tx
          .insert(copilotMedia)
          .values({
            mediaId,
            tenantId,
            memberId: ctx.member.id,
            memberName: ctx.member.name,
            chat: ctx.chat.chat,
            propertyTitle,
            position: i + 1,
            // enlaza la foto de WhatsApp con la guardada (Bandeja › Copiloto).
            sourceRef: m.id,
          })
          .onConflictDoNothing(),
      )
    } catch (err) {
      const failure = describeError(err)
      const text = await reportFailure(ctx.deps, tenantId, failure, { photo: i + 1 }, err)
      problems.push(`La foto ${i + 1} no se guardó: ${text}`)
    }
  }
  return { urls, problems }
}
