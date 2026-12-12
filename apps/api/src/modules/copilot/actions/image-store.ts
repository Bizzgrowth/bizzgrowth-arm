import {
  type CopilotImagesConfig,
  copilotImagesConfigSchema,
  defaultCopilotImagesConfig,
} from '@inmobiliaria/contracts'
import { and, desc, eq, gte, inArray, max, sql } from 'drizzle-orm'
import {
  copilotImageEvents,
  copilotImages,
  copilotMessages,
  messageFormats,
} from '../../../db/schema'
import type { CopilotAttachment } from '../store'
import type { CopilotDeps } from './types'

/*
 * ALMACÉN de las versiones de imagen del copiloto (COPILOTO.md §10.5). Tablas de SOLO
 * AGREGAR (`copilot_images` + `copilot_image_events`, como sistema) y archivos en el almacenamiento
 * PRIVADO del chat (`<tenant>/whatsapp/copilot-images/<id>.<ext>`: Evolution los envía y en el
 * panel solo los abre quien puede leer los chats). El HILO es por persona y chat: nunca se mezclan
 * las vistas previas de dos personas de un grupo.
 */

export type ImageRow = typeof copilotImages.$inferSelect
export type ImageInsert = typeof copilotImages.$inferInsert

const KIND = 'copilot_images'
/** «Justo después» de una vista previa: lo que escribe después se aplica a ESA (ver image-edit). */
export const THREAD_MINUTES = 60
const EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
}

export const previewKey = (tenantId: string, id: string, mime: string) =>
  `${tenantId}/whatsapp/copilot-images/${id}.${EXT[mime] ?? 'png'}`

/** Configuración «Imágenes con IA» (sin fila o inválida = valores por defecto: apagado). */
export async function loadImagesConfig(
  deps: Pick<CopilotDeps, 'data'>,
  tenantId: string,
): Promise<CopilotImagesConfig> {
  const [row] = await deps.data.withSystem(
    (tx) =>
      tx
        .select({ config: messageFormats.config })
        .from(messageFormats)
        .where(and(eq(messageFormats.tenantId, tenantId), eq(messageFormats.kind, KIND))),
    { readOnly: true },
  )
  const parsed = copilotImagesConfigSchema.safeParse(row?.config ?? {})
  return parsed.success ? parsed.data : defaultCopilotImagesConfig()
}

/** Imágenes con IA (no los recortes ni las copias) en las últimas 24 h: persona e inmobiliaria. */
export async function imagesUsed(
  deps: Pick<CopilotDeps, 'data'>,
  a: { tenantId: string; memberId: string; now: Date },
): Promise<{ member: number; tenant: number; costUsd: number }> {
  const since = new Date(a.now.getTime() - 24 * 3_600_000)
  const [row] = await deps.data.withSystem(
    (tx) =>
      tx
        .select({
          tenant: sql<number>`count(*)::int`,
          member: sql<number>`count(*) filter (where ${copilotImages.memberId} = ${a.memberId})::int`,
          cost: sql<number>`coalesce(sum(${copilotImages.costUsd}), 0)::float8`,
        })
        .from(copilotImages)
        .where(
          and(
            eq(copilotImages.tenantId, a.tenantId),
            inArray(copilotImages.kind, ['edit', 'create']),
            inArray(copilotImages.status, ['preview', 'blocked']),
            gte(copilotImages.createdAt, since),
          ),
        ),
    { readOnly: true },
  )
  return { member: row?.member ?? 0, tenant: row?.tenant ?? 0, costUsd: row?.cost ?? 0 }
}

type Thread = { tenantId: string; chat: string; memberId: string }

const thread = (t: Thread) =>
  and(
    eq(copilotImages.tenantId, t.tenantId),
    eq(copilotImages.chat, t.chat),
    eq(copilotImages.memberId, t.memberId),
    eq(copilotImages.status, 'preview'),
  )

async function one(deps: Pick<CopilotDeps, 'data'>, where: ReturnType<typeof and>) {
  const [row] = await deps.data.withSystem(
    (tx) =>
      tx.select().from(copilotImages).where(where).orderBy(desc(copilotImages.createdAt)).limit(1),
    { readOnly: true },
  )
  return row ?? null
}

/** La vista previa más reciente de ESA persona en ESE chat (desde `since`, si se da). */
export const latestPreview = (deps: Pick<CopilotDeps, 'data'>, t: Thread, since?: Date) =>
  one(deps, and(thread(t), since ? gte(copilotImages.createdAt, since) : undefined))

export const previewByNumber = (deps: Pick<CopilotDeps, 'data'>, t: Thread, n: number) =>
  one(deps, and(thread(t), eq(copilotImages.number, n)))

/** La vista previa que la persona CITÓ (solo las suyas, en ese chat). */
export const previewByMessage = (deps: Pick<CopilotDeps, 'data'>, t: Thread, messageId: string) =>
  one(deps, and(thread(t), eq(copilotImages.messageId, messageId)))

/**
 * Producción: la persona citó la Vista previa 7 («esta me encantó, dámela en 16:9») y el
 * copiloto preguntó «¿cuál de las dos?». Si lo citado es una vista previa SUYA, la IA lo recibe
 * dicho sin ambigüedad.
 */
export async function quotedPreviewNote(
  deps: Pick<CopilotDeps, 'data'>,
  t: Thread,
  messageId: string,
): Promise<string | null> {
  const row = await previewByMessage(deps, t, messageId)
  if (!row) return null
  return `Vista previa ${row.number} (la imagen que le enviaste). Lo que pide ahora es sobre ESA: usa "preview": ${row.number} y no preguntes cuál.`
}

/** Foto de un apartamento que el copiloto envió («muéstrame la 3») y la persona citó. */
export async function sentPhotoByMessage(
  deps: Pick<CopilotDeps, 'data'>,
  a: { tenantId: string; chat: string; messageId: string },
): Promise<{ url: string; propertyId: string; caption: string } | null> {
  const [row] = await deps.data.withSystem(
    (tx) =>
      tx
        .select({ attachment: copilotMessages.attachment })
        .from(copilotMessages)
        .where(
          and(
            eq(copilotMessages.tenantId, a.tenantId),
            eq(copilotMessages.chat, a.chat),
            eq(copilotMessages.direction, 'out'),
            eq(copilotMessages.providerMessageId, a.messageId),
          ),
        )
        .limit(1),
    { readOnly: true },
  )
  const att = row?.attachment as CopilotAttachment | null | undefined
  return att?.type === 'image' && att.propertyId ? att : null
}

export async function nextNumber(deps: Pick<CopilotDeps, 'data'>, t: Thread): Promise<number> {
  const [row] = await deps.data.withSystem(
    (tx) =>
      tx
        .select({ n: max(copilotImages.number) })
        .from(copilotImages)
        .where(
          and(
            eq(copilotImages.tenantId, t.tenantId),
            eq(copilotImages.chat, t.chat),
            eq(copilotImages.memberId, t.memberId),
          ),
        ),
    { readOnly: true },
  )
  return (row?.n ?? 0) + 1
}

export async function insertVersion(deps: Pick<CopilotDeps, 'data'>, row: ImageInsert) {
  const [out] = await deps.data.withSystem((tx) => tx.insert(copilotImages).values(row).returning())
  if (!out) throw new Error('no se guardó la versión de la imagen')
  return out
}

export async function insertEvent(
  deps: Pick<CopilotDeps, 'data'>,
  row: typeof copilotImageEvents.$inferInsert,
) {
  await deps.data.withSystem((tx) => tx.insert(copilotImageEvents).values(row))
}

/** La cadena de una versión, de la ORIGINAL a ella (máx. 30 eslabones). */
export async function chainOf(
  deps: Pick<CopilotDeps, 'data'>,
  tenantId: string,
  id: string,
): Promise<ImageRow[]> {
  const out: ImageRow[] = []
  let next: string | null = id
  await deps.data.withSystem(
    async (tx) => {
      while (next && out.length < 30) {
        const [row] = await tx
          .select()
          .from(copilotImages)
          .where(and(eq(copilotImages.tenantId, tenantId), eq(copilotImages.id, next)))
        if (!row) break
        out.unshift(row)
        next = row.parentId
      }
    },
    { readOnly: true },
  )
  return out
}

/** ¿El archivo de esta versión ya venció (retención)? */
export async function isExpired(
  deps: Pick<CopilotDeps, 'data'>,
  a: { tenantId: string; id: string },
) {
  const [row] = await deps.data.withSystem(
    (tx) =>
      tx
        .select({ id: copilotImageEvents.id })
        .from(copilotImageEvents)
        .where(
          and(
            eq(copilotImageEvents.tenantId, a.tenantId),
            eq(copilotImageEvents.imageId, a.id),
            eq(copilotImageEvents.kind, 'expired'),
          ),
        )
        .limit(1),
    { readOnly: true },
  )
  return Boolean(row)
}

/** Bytes de un archivo del almacenamiento de la inmobiliaria (vista previa o foto pública). */
export async function readImage(
  deps: Pick<CopilotDeps, 'integrations' | 'storage'>,
  tenantId: string,
  url: string,
): Promise<{ data: Uint8Array; mime: string } | null> {
  const got = await deps.integrations.loadMedia(url, { tenantId, allowConversationMedia: true })
  return got ? { data: got.data, mime: got.mimeType } : null
}
