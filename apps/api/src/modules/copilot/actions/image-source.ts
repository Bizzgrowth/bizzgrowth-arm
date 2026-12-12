import { propertyName } from '../format'
import {
  type ImageRow,
  isExpired,
  latestPreview,
  previewByMessage,
  previewByNumber,
  readImage,
  sentPhotoByMessage,
  THREAD_MINUTES,
} from './image-store'
import { loadProperty } from './property'
import type { ActionCtx } from './types'

/*
 * DE QUÉ IMAGEN se habla (COPILOTO.md §10.5, «hilo de edición»). En este orden:
 *   1. «la vista previa 2» (número)            → esa vista previa (de ESA persona en ESE chat);
 *   2. CITA a una vista previa                  → esa;
 *   3. CITA a una foto de un apartamento que el copiloto envió → la ORIGINAL; si ya hay una vista
 *      previa de esa misma foto, pregunta en una línea «¿Sobre la vista previa N o sobre la original?»;
 *   4. una imagen que la persona mandó al chat  → hilo nuevo con esa imagen;
 *   5. nombra una foto de un apartamento («ahora la 5», «la portada», «la original») → hilo nuevo
 *      (si ya editó ESA foto, pregunta igual que en 3);
 *   6. nada de lo anterior y hay una vista previa suya de la última hora → ESA (la más reciente);
 *   7. la foto que indicó la IA, o se pregunta cuál.
 * Nunca se toma la vista previa de otra persona: todas las búsquedas van por persona y chat.
 *
 * la INTENCIÓN la dice la IA, no un regex en español: "photo" solo cuando la persona nombró
 * una foto en ESTE mensaje (si sigue pidiendo cambios, la IA no lo pone y se sigue el hilo) y
 * "source": 'preview' (sobre la vista previa / la última versión) u 'original' (la foto de la
 * publicación, desde cero), en cualquier idioma.
 */

export type Pic = { data: Uint8Array; mime: string }

export type Source =
  | { kind: 'preview'; row: ImageRow; pic: Pic }
  | {
      kind: 'listing'
      propertyId: string
      title: string
      position: number
      url: string
      known: string
      pic: Pic
    }
  | { kind: 'chat'; ref: string; pic: Pic; refs: Pic[] }

export type Resolved = { ok: true; source: Source } | { ok: false; reply: string; ask?: boolean }

const num = (v: unknown) => {
  const n = Number(v)
  return Number.isInteger(n) && n > 0 ? n : null
}

const thread = (ctx: ActionCtx) => ({
  tenantId: ctx.scope.auth.tenant.id,
  chat: ctx.chat.chat,
  memberId: ctx.member.id,
})

async function previewPic(ctx: ActionCtx, row: ImageRow): Promise<Resolved> {
  const tenantId = ctx.scope.auth.tenant.id
  if (!row.storageKey || (await isExpired(ctx.deps, { tenantId, id: row.id }))) {
    return {
      ok: false,
      reply: `La vista previa ${row.number} ya venció y se borró. Pídeme el cambio sobre la foto original.`,
    }
  }
  const pic = await readImage(ctx.deps, tenantId, ctx.deps.storage.urlFor(row.storageKey))
  if (!pic)
    return { ok: false, reply: `No pude leer la vista previa ${row.number}. Pídemela de nuevo.` }
  return { ok: true, source: { kind: 'preview', row, pic } }
}

async function listingPic(
  ctx: ActionCtx,
  p: {
    id: string
    title: string
    propertyCode: string | null
    images: string[]
    description?: string | null
    amenities?: string[] | null
  },
  position: number,
): Promise<Resolved> {
  const url = p.images[position - 1]
  if (!url) {
    return {
      ok: false,
      reply: `${propertyName(p)} tiene ${p.images.length} fotos: dime cuál por su número.`,
    }
  }
  const pic = await readImage(ctx.deps, ctx.scope.auth.tenant.id, url)
  if (!pic) return { ok: false, reply: `No pude leer la foto ${position} de ${propertyName(p)}.` }
  const known = [p.title, p.description ?? '', ...(p.amenities ?? [])].join(' ')
  return {
    ok: true,
    source: { kind: 'listing', propertyId: p.id, title: p.title, position, url, known, pic },
  }
}

/** ¿Ya hay una vista previa de ESTA persona que salió de esa misma foto? (para preguntar). */
async function previewOfSameSource(ctx: ActionCtx, url: string): Promise<ImageRow | null> {
  const last = await latestPreview(ctx.deps, thread(ctx))
  return last && last.sourceUrl === url ? last : null
}

const askWhich = (row: ImageRow) =>
  `¿Sobre la vista previa ${row.number} o sobre la foto original? Dime «sobre la vista previa» o «sobre la original».`

export async function resolveSource(
  ctx: ActionCtx,
  params: Record<string, unknown>,
): Promise<Resolved> {
  const t = thread(ctx)
  const wantsOriginal = params.source === 'original'
  const wantsPreview = params.source === 'preview'
  // 1. «la vista previa 2»
  const n = num(params.preview)
  if (n) {
    const row = await previewByNumber(ctx.deps, t, n)
    return row ? previewPic(ctx, row) : { ok: false, reply: `No encuentro tu vista previa ${n}.` }
  }
  if (ctx.quotedId) {
    // 2. citó una vista previa (solo las suyas).
    const quoted = await previewByMessage(ctx.deps, t, ctx.quotedId)
    if (quoted) return previewPic(ctx, quoted)
    // 3. citó una foto de un apartamento que el copiloto envió.
    const sent = await sentPhotoByMessage(ctx.deps, { ...t, messageId: ctx.quotedId })
    if (sent) {
      const p = await loadProperty(ctx, null, sent.propertyId)
      const position = p ? p.images.indexOf(sent.url) + 1 : 0
      if (p && position > 0) {
        const prior = await previewOfSameSource(ctx, sent.url)
        if (prior && wantsPreview) return previewPic(ctx, prior)
        if (prior && !wantsOriginal) return { ok: false, reply: askWhich(prior), ask: true }
        return listingPic(ctx, p, position)
      }
    }
  }
  // 4. una imagen que mandó al chat (la primera es la que se edita; las demás, referencias).
  if (ctx.media.length) {
    const [first] = ctx.media
    if (!first) return { ok: false, reply: 'No me llegó la imagen.' }
    const pics: Pic[] = []
    for (const m of ctx.media.slice(0, 14)) {
      try {
        const got = await ctx.channel.provider.downloadMedia({ id: m.id, mimeType: m.mime })
        pics.push({ data: got.data, mime: got.mimeType })
      } catch {
        return { ok: false, reply: 'No pude descargar la imagen de WhatsApp; reenvíamela.' }
      }
    }
    const [pic, ...refs] = pics
    if (!pic) return { ok: false, reply: 'No me llegó la imagen.' }
    return { ok: true, source: { kind: 'chat', ref: first.id, pic, refs } }
  }
  // 5. nombra una foto de un apartamento.
  const photo = num(params.photo)
  const p = await loadProperty(ctx, params.property, params.property_id)
  if (photo && p) {
    const url = p.images[photo - 1]
    const prior = url ? await previewOfSameSource(ctx, url) : null
    if (prior && wantsPreview) return previewPic(ctx, prior)
    if (prior && !wantsOriginal) return { ok: false, reply: askWhich(prior), ask: true }
    return listingPic(ctx, p, photo)
  }
  // 6. sigue su hilo: la vista previa más reciente de ESA persona (la última hora).
  const since = new Date(ctx.now.getTime() - THREAD_MINUTES * 60_000)
  const last = await latestPreview(ctx.deps, t, since)
  if (last && !wantsOriginal) return previewPic(ctx, last)
  // 7. sin hilo ni foto: se pregunta cuál.
  if (photo && !p) return { ok: false, reply: `¿De cuál apartamento es la foto ${photo}?` }
  return {
    ok: false,
    reply:
      '¿Qué imagen edito? Dime el número de la foto y el apartamento («retoca la 3 del 101») o mándamela por aquí.',
  }
}
