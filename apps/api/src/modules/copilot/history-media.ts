import type {
  CopilotMessageKind,
  CopilotPhotoState,
  CopilotPropertyRef,
  MessageMedia,
} from '@inmobiliaria/contracts'
import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { copilotActions, copilotMedia, properties, propertyMedia } from '../../db/schema'
import type { CopilotAttachment, MediaRef } from './store'

/*
 * MULTIMEDIA del historial del copiloto, en el MISMO formato que los adjuntos de la Bandeja
 * (`MessageMedia`), para reutilizar sus burbujas, visor y reproductor:
 *   - nota de voz: el audio guardado en el almacenamiento PRIVADO (`<tenant>/whatsapp/…`): la API lo
 *     firma solo para quien puede leerlo (`sign-private-media.ts`); su transcripción es el texto;
 *   - foto que mandó la persona: de WhatsApp solo se guardó la referencia. Si se usó en un cambio
 *     confirmado, quedó en un apartamento (`copilot_media.source_ref`) y se muestra ESA (pública,
 *     con su miniatura y el enlace a la ficha). Si no, «foto recibida (no se guardó)»: nunca se
 *     descarga de WhatsApp solo para mostrarla;
 *   - foto que envió el copiloto («muéstrame la 3»): la de la propiedad.
 * Fotos de antes de 0490 (sin `source_ref`): se enlazan por la propuesta aplicada (persona, chat,
 * número de la foto y los minutos siguientes a la confirmación).
 */

export type UrlFor = (key: string) => string

/** Foto guardada en un apartamento (o ya quitada de él). */
export interface SavedPhoto {
  url: string | null
  thumbUrl: string | null
  width: number | null
  height: number | null
  property: CopilotPropertyRef | null
}

const LEGACY_WINDOW_MS = 10 * 60_000

export function imageMedia(
  photo: { url: string; thumbUrl: string | null; width?: number | null; height?: number | null },
  caption: string | null = null,
): MessageMedia {
  return {
    url: photo.url,
    mime: 'image/webp',
    size: null,
    name: null,
    width: photo.width ?? null,
    height: photo.height ?? null,
    durationMs: null,
    previewUrl: photo.url,
    thumbUrl: photo.thumbUrl,
    posterUrl: null,
    playUrl: null,
    waveform: null,
    animated: false,
    voice: false,
    caption,
    transcript: null,
    aiSummary: null,
    status: 'ready',
  }
}

function voiceMedia(
  a: Extract<CopilotAttachment, { type: 'voice' }>,
  transcript: string | null,
  playUrl: string | null = null,
) {
  return {
    ...imageMedia({ url: a.url, thumbUrl: null }),
    mime: a.mime,
    size: a.size,
    previewUrl: null,
    // versión AAC (Safari/iOS) si el servicio `media` ya la generó.
    playUrl,
    voice: true,
    transcript,
    // audio vencido (retención de 90 días): solo queda la transcripción.
    ...(a.expired ? { expired: true } : {}),
  } satisfies MessageMedia
}

const quarantined = (key: string | null, tenantId: string) =>
  Boolean(key?.startsWith(`${tenantId}/quarantine/`))

/** Fila de `property_media` → miniatura visible (nada si la moderación la ocultó). */
function visible(
  m: typeof propertyMedia.$inferSelect,
  urlFor: UrlFor,
): Omit<SavedPhoto, 'property'> | null {
  if (m.moderationStatus === 'rejected') return null
  const thumb = m.thumbKey && !quarantined(m.thumbKey, m.tenantId) ? urlFor(m.thumbKey) : null
  return { url: m.url, thumbUrl: thumb, width: m.width, height: m.height }
}

/** Apartamentos (id y título) que tienen hoy alguna de estas fotos. */
async function propertiesWith(tx: Tx, urls: string[]) {
  if (!urls.length) return new Map<string, CopilotPropertyRef>()
  const rows = await tx
    .select({ id: properties.id, title: properties.title, images: properties.images })
    .from(properties)
    .where(sql`${properties.images} && ${sql.param(urls)}::text[]`)
  const out = new Map<string, CopilotPropertyRef>()
  for (const r of rows) {
    for (const u of r.images) if (urls.includes(u)) out.set(u, { id: r.id, title: r.title })
  }
  return out
}

/** Miniaturas de fotos de propiedades por su URL (fotos enviadas, quitadas u ordenadas). */
export async function photosByUrl(
  tx: Tx,
  urls: string[],
  urlFor: UrlFor,
): Promise<Map<string, SavedPhoto>> {
  const unique = [...new Set(urls.filter(Boolean))]
  if (!unique.length) return new Map()
  const [rows, owners] = await Promise.all([
    tx.select().from(propertyMedia).where(inArray(propertyMedia.url, unique)),
    propertiesWith(tx, unique),
  ])
  const byUrl = new Map(rows.map((r) => [r.url, r]))
  return new Map(
    unique.map((u) => {
      const row = byUrl.get(u)
      const v = row ? visible(row, urlFor) : { url: u, thumbUrl: null, width: null, height: null }
      return [
        u,
        v
          ? { ...v, property: owners.get(u) ?? null }
          : { url: null, thumbUrl: null, width: null, height: null, property: null },
      ]
    }),
  )
}

/**
 * Fotos de WhatsApp (por su id) que quedaron guardadas en un apartamento. Las que no están en el
 * mapa nunca se guardaron.
 */
export async function savedPhotos(
  tx: Tx,
  chat: string,
  refs: string[],
  urlFor: UrlFor,
): Promise<Map<string, SavedPhoto>> {
  const unique = [...new Set(refs)]
  if (!unique.length) return new Map()
  const direct = await tx
    .select({ ref: copilotMedia.sourceRef, m: propertyMedia })
    .from(copilotMedia)
    .innerJoin(propertyMedia, eq(propertyMedia.id, copilotMedia.mediaId))
    .where(and(eq(copilotMedia.chat, chat), inArray(copilotMedia.sourceRef, unique)))
  const found = new Map<string, typeof propertyMedia.$inferSelect>()
  for (const r of direct) if (r.ref) found.set(r.ref, r.m)
  const missing = unique.filter((r) => !found.has(r))
  if (missing.length)
    for (const [ref, m] of await legacyPhotos(tx, chat, missing)) found.set(ref, m)
  const owners = await propertiesWith(
    tx,
    [...found.values()].map((m) => m.url),
  )
  const out = new Map<string, SavedPhoto>()
  for (const [ref, m] of found) {
    const v = visible(m, urlFor)
    const property = owners.get(m.url) ?? null
    // Ya no está en ningún apartamento (la quitaron) u oculta por la moderación.
    out.set(
      ref,
      v && property
        ? { ...v, property }
        : { url: null, thumbUrl: null, width: null, height: null, property: null },
    )
  }
  return out
}

/** Antes de 0490: por la propuesta aplicada que llevaba esas fotos (número = posición). */
async function legacyPhotos(tx: Tx, chat: string, refs: string[]) {
  const acts = await tx
    .select({
      memberId: copilotActions.memberId,
      resolvedAt: copilotActions.resolvedAt,
      payload: copilotActions.payload,
    })
    .from(copilotActions)
    .where(
      and(
        eq(copilotActions.chat, chat),
        inArray(copilotActions.status, ['applied', 'failed']),
        sql`${copilotActions.payload}::text like '%add_photos%'`,
      ),
    )
    .limit(50)
  const out = new Map<string, typeof propertyMedia.$inferSelect>()
  for (const a of acts) {
    const ops = (a.payload as { ops?: { kind: string; payload: { media?: MediaRef[] } }[] }).ops
    const media = (ops ?? []).find((o) => o.kind === 'add_photos')?.payload.media ?? []
    if (!a.resolvedAt || !a.memberId || !media.some((m) => refs.includes(m.id))) continue
    const rows = await tx
      .select({ position: copilotMedia.position, m: propertyMedia })
      .from(copilotMedia)
      .innerJoin(propertyMedia, eq(propertyMedia.id, copilotMedia.mediaId))
      .where(
        and(
          eq(copilotMedia.chat, chat),
          eq(copilotMedia.memberId, a.memberId),
          isNull(copilotMedia.sourceRef),
          sql`${copilotMedia.createdAt} between ${a.resolvedAt} and ${new Date(a.resolvedAt.getTime() + LEGACY_WINDOW_MS)}`,
        ),
      )
    for (const r of rows) {
      const ref = media[r.position - 1]?.id
      if (ref && refs.includes(ref) && !out.has(ref)) out.set(ref, r.m)
    }
  }
  return out
}

/** Lo que muestra la burbuja de un mensaje (tipo, multimedia, estado de la foto, apartamento). */
export function messageView(
  m: { media: unknown; attachment: unknown; text: string | null },
  ctx: {
    saved: Map<string, SavedPhoto>
    byUrl: Map<string, SavedPhoto>
    /** URL del audio original → URL de su versión AAC (ya generada). */
    play?: Map<string, string>
  },
): {
  kind: CopilotMessageKind
  media: MessageMedia | null
  photo: CopilotPhotoState | null
  property: CopilotPropertyRef | null
} {
  const att = m.attachment as CopilotAttachment | null
  if (att?.type === 'voice') {
    const play = ctx.play?.get(att.url) ?? null
    return { kind: 'voice', media: voiceMedia(att, m.text, play), photo: null, property: null }
  }
  if (att?.type === 'ai_image') {
    // vista previa con IA (privada: la API la firma para quien puede leer los chats).
    const media = att.url ? imageMedia({ url: att.url, thumbUrl: null }, att.caption) : null
    return { kind: 'image', media, photo: media ? 'sent' : 'removed', property: null }
  }
  if (att?.type === 'video') {
    // el video para estados, con el reproductor de la Bandeja.
    const media: MessageMedia = {
      ...imageMedia({ url: att.url, thumbUrl: null }, att.caption),
      mime: 'video/mp4',
      size: att.size,
      width: 1080,
      height: 1920,
      durationMs: att.durationMs,
      previewUrl: null,
      playUrl: att.url,
    }
    return { kind: 'video', media, photo: 'sent', property: null }
  }
  if (att?.type === 'image') {
    const p = ctx.byUrl.get(att.url)
    return {
      kind: 'image',
      media: p?.url ? imageMedia({ ...p, url: p.url }, att.caption) : null,
      photo: p?.url ? 'sent' : 'removed',
      property: p?.property ?? null,
    }
  }
  const ref = m.media as MediaRef | null
  if (!ref?.id) return { kind: 'text', media: null, photo: null, property: null }
  const kind = ref.kind === 'document' ? 'document' : 'image'
  const saved = ctx.saved.get(ref.id)
  if (!saved) return { kind, media: null, photo: 'discarded', property: null }
  if (!saved.url) return { kind, media: null, photo: 'removed', property: null }
  return {
    // Un documento con imagen guardado en un apartamento ya es una foto.
    kind: 'image',
    media: imageMedia({ ...saved, url: saved.url }),
    photo: 'saved',
    property: saved.property,
  }
}
