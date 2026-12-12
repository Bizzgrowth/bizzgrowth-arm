import { randomUUID } from 'node:crypto'
import { and, asc, desc, eq, inArray, or } from 'drizzle-orm'
import { copilotImageEvents, copilotImages } from '../../../db/schema'
import { propertyName } from '../format'
import { formatLabel } from './image-formats'
import { fail, imageGate } from './image-gen'
import {
  type ImageRow,
  insertVersion,
  isExpired,
  nextNumber,
  previewByNumber,
  previewKey,
  readImage,
} from './image-store'
import { loadProperty } from './property'
import type { ActionCtx, QueryDef, QueryResult } from './types'

/*
 * VERSIONES (COPILOTO.md §10.5): «muéstrame las versiones de la foto 3 del Mirador» lista la
 * original, las vistas previas que salieron de ella (con su instrucción) y cuándo se guardó cuál;
 * «vuelve a la versión 2» copia esa vista previa como la más reciente del hilo (sin IA ni costo) y
 * la reenvía: lo siguiente que pida se aplica a ella. «Recupera la original» es una PROPUESTA con
 * SÍ (`restore_photo`, image-save.ts).
 */

const dt = (d: Date, tz: string) =>
  d.toLocaleString('es-CO', {
    timeZone: tz,
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  })

const clip = (t: string, n = 60) => (t.length > n ? `${t.slice(0, n)}…` : t)

async function useVersion(ctx: ActionCtx, n: number): Promise<QueryResult> {
  const tenantId = ctx.scope.auth.tenant.id
  const thread = { tenantId, chat: ctx.chat.chat, memberId: ctx.member.id }
  const row = await previewByNumber(ctx.deps, thread, n)
  if (!row) return fail(`No encuentro tu vista previa ${n}.`)
  if (!row.storageKey || (await isExpired(ctx.deps, { tenantId, id: row.id }))) {
    return fail(`La vista previa ${n} ya venció y se borró.`)
  }
  const pic = await readImage(ctx.deps, tenantId, ctx.deps.storage.urlFor(row.storageKey))
  if (!pic) return fail(`No pude leer la vista previa ${n}.`)
  const id = randomUUID()
  const key = previewKey(tenantId, id, row.mimeType ?? pic.mime)
  await ctx.deps.storage.put(key, pic.data, row.mimeType ?? pic.mime)
  const number = await nextNumber(ctx.deps, thread)
  const caption = [
    `Vista previa ${number}`,
    formatLabel(row.aspectRatio, row.width, row.height),
    `copia de la ${n}`,
  ].join(' · ')
  const sent = await ctx.channel.provider
    .sendMedia(ctx.replyTo ?? '', { url: ctx.deps.storage.urlFor(key), type: 'image', caption })
    .catch(() => null)
  await insertVersion(ctx.deps, {
    ...thread,
    id,
    number,
    kind: 'copy',
    status: 'preview',
    parentId: row.id,
    rootId: row.rootId ?? row.id,
    sourceKind: row.sourceKind,
    propertyId: row.propertyId,
    sourcePosition: row.sourcePosition,
    sourceUrl: row.sourceUrl,
    sourceRef: row.sourceRef,
    instruction: `volver a la versión ${n}`,
    instructions: row.instructions,
    category: row.category,
    aspectRatio: row.aspectRatio,
    width: row.width,
    height: row.height,
    storageKey: key,
    mimeType: row.mimeType,
    sizeBytes: pic.data.byteLength,
    model: 'copia',
    messageId: sent?.messageId ?? null,
  })
  const text = `Listo: volví a la versión ${n}. Te la envié como la vista previa ${number}; lo siguiente que me pidas se aplica a ella (sin costo).`
  return { ok: true, text, log: text }
}

export const imageVersionsQuery: QueryDef = {
  kind: 'image_versions',
  level: 'query',
  description:
    'VERSIONES de una foto o de una vista previa («muéstrame las versiones de la foto 3 del Mirador») o volver a una («vuelve a la versión 2» → "use": 2, sin costo). Para poner otra vez la foto original en la publicación usa restore_photo.',
  params: '{"property": "P1", "photo": 3, "preview": 2, "use": 2}',
  async run(ctx, params) {
    const gate = await imageGate(ctx, 'images')
    if ('refuse' in gate) return gate.refuse
    const use = Number(params.use)
    if (Number.isInteger(use) && use > 0) return useVersion(ctx, use)
    const tenantId = ctx.scope.auth.tenant.id
    const p = await loadProperty(ctx, params.property, params.property_id)
    const photo = Number(params.photo)
    const url = p && Number.isInteger(photo) ? p.images[photo - 1] : undefined
    if (!p || !url)
      return fail('¿De cuál foto? Dime su número y el apartamento («versiones de la 3 del 101»).')
    const { versions, events } = await ctx.deps.data.withSystem(
      async (tx) => {
        const evs = await tx
          .select()
          .from(copilotImageEvents)
          .where(
            and(
              eq(copilotImageEvents.tenantId, tenantId),
              eq(copilotImageEvents.propertyId, p.id),
              or(eq(copilotImageEvents.savedUrl, url), eq(copilotImageEvents.replacedUrl, url)),
            ),
          )
          .orderBy(desc(copilotImageEvents.createdAt))
        const saved = evs.find((e) => e.savedUrl === url && e.kind === 'saved')
        const originUrl = saved?.replacedUrl ?? url
        const rows = await tx
          .select()
          .from(copilotImages)
          .where(
            and(
              eq(copilotImages.tenantId, tenantId),
              eq(copilotImages.propertyId, p.id),
              inArray(copilotImages.sourceUrl, [originUrl, url]),
              eq(copilotImages.status, 'preview'),
            ),
          )
          .orderBy(asc(copilotImages.createdAt))
          .limit(30)
        return { versions: rows, events: evs }
      },
      { readOnly: true },
    )
    const saved = events.find((e) => e.savedUrl === url && e.kind === 'saved')
    const lines = [`Versiones de la foto ${photo} de ${propertyName(p)}:`]
    lines.push(
      saved ? '• Original (reemplazada; se conserva)' : '• Original (la que está publicada)',
    )
    for (const v of versions as ImageRow[]) {
      const base = v.parentId ? versions.find((x) => x.id === v.parentId)?.number : null
      lines.push(
        `• Vista previa ${v.number}${base ? ` (basada en la ${base})` : ''} · «${clip(v.instruction)}» · ${dt(v.createdAt, ctx.timezone)}${saved?.imageId === v.id ? ' · GUARDADA' : ''}`,
      )
    }
    if (!versions.length) lines.push('• Sin versiones con IA todavía.')
    if (saved)
      lines.push('Para volver a poner la original dime «recupera la original de la foto N».')
    lines.push('Para seguir desde una vista previa: «vuelve a la versión N».')
    const text = lines.join('\n')
    return { ok: true, text, log: text }
  },
}
