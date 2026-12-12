import { COPILOT_CATALOG_RATIO, PROPERTY_MAX_IMAGES } from '@inmobiliaria/contracts'
import { and, desc, eq } from 'drizzle-orm'
import { copilotImageEvents, copilotMedia, propertyMedia } from '../../../db/schema'
import { errors } from '../../../lib/errors'
import { assertStorageQuota } from '../../billing/guard'
import * as repo from '../../properties/repo'
import { updateProperty } from '../../properties/service'
import { uploadSimple } from '../../property-media/service'
import { bold, propertyName } from '../format'
import { formatLabel } from './image-formats'
import { checkImageRequest } from './image-policy'
import { insertEvent, isExpired, latestPreview, previewByNumber, readImage } from './image-store'
import { loadProperty } from './property'
import { type ActionCtx, type ActionDef, type Prepared, refuse } from './types'

/*
 * GUARDAR una vista previa en una publicación (`save_image`) y RECUPERAR la original
 * (`restore_photo`): PROPUESTAS con el SÍ de la misma persona y el nivel «Consultar y hacer cambios»
 * (además del permiso de imágenes para generar). Al guardar: honestidad comercial de TODA la cadena,
 * aviso si el formato no es el del catálogo, la MISMA subida del panel (`uploadSimple`: firma,
 * tamaños, procesamiento y moderación; cuota de almacenamiento), la foto queda marcada «editada con
 * IA», `updateProperty` (auditoría «desde WhatsApp por <persona>») y el evento `saved` con la foto
 * que reemplazó: esa NO se borra (la limpieza de huérfanas la respeta) y se puede volver a poner.
 */

const MODES = {
  replace: 'Reemplazar una foto',
  append: 'Agregar al final',
  cover: 'Dejar de portada',
} as const
type Mode = keyof typeof MODES

const thread = (ctx: ActionCtx) => ({
  tenantId: ctx.scope.auth.tenant.id,
  chat: ctx.chat.chat,
  memberId: ctx.member.id,
})

export const saveImageAction: ActionDef = {
  kind: 'save_image',
  description:
    'GUARDAR una vista previa (imagen editada o creada con IA) en un apartamento: "mode" replace (reemplazar la foto "position"), append (al final) o cover (de portada). Sin "preview" = la última vista previa de la persona.',
  params: '{"preview": 2, "property": "P1", "mode": "replace|append|cover", "position": 3}',
  async prepare(ctx, params): Promise<Prepared> {
    const n = Number(params.preview)
    const row =
      Number.isInteger(n) && n > 0
        ? await previewByNumber(ctx.deps, thread(ctx), n)
        : await latestPreview(ctx.deps, thread(ctx))
    if (!row)
      return refuse(
        'No tengo una vista previa tuya para guardar. Pídeme primero la imagen.',
        'not_found',
      )
    if (
      !row.storageKey ||
      (await isExpired(ctx.deps, { tenantId: thread(ctx).tenantId, id: row.id }))
    ) {
      return refuse(
        `La vista previa ${row.number} ya venció y se borró. Pídemela de nuevo.`,
        'expired',
      )
    }
    const p =
      (await loadProperty(ctx, params.property, params.property_id)) ??
      (row.propertyId ? await loadProperty(ctx, null, row.propertyId) : null)
    if (!p) return refuse(`¿En cuál apartamento guardo la vista previa ${row.number}?`, 'not_found')
    // Honestidad comercial: TODAS las instrucciones de la cadena, ahora que va a una publicación.
    const known = [p.title, p.description ?? '', ...(p.amenities ?? [])].join(' ')
    const policy = checkImageRequest({
      text: (row.instructions as string[]).join(' | '),
      listing: true,
      known,
    })
    if (!policy.ok) return refuse(policy.reply, 'validation')
    const sameSource = row.propertyId === p.id && row.sourcePosition
    const mode = (Object.hasOwn(MODES, String(params.mode)) ? params.mode : null) as Mode | null
    if (!mode) {
      const options = [
        ...(sameSource
          ? [{ id: 'replace', label: `Reemplazar la foto ${row.sourcePosition}` }]
          : []),
        { id: 'append', label: 'Agregar al final' },
        { id: 'cover', label: 'Dejar de portada' },
      ]
      return {
        ok: false,
        code: 'validation',
        reply: `¿Cómo guardo la vista previa ${row.number} en ${propertyName(p)}?\n${options.map((o, i) => `${i + 1}) ${o.label}`).join('\n')}`,
        choice: {
          action: 'save_image',
          // Los MISMOS parámetros de la IA (así se reconoce la operación al elegir).
          params,
          options,
          param: 'mode',
        },
      }
    }
    const position = Number(params.position) || (sameSource ? Number(row.sourcePosition) : 0)
    if (mode === 'replace' && !p.images[position - 1]) {
      return refuse(
        `¿Cuál foto de ${propertyName(p)} reemplazo? Tiene ${p.images.length}: dime su número.`,
      )
    }
    if (mode !== 'replace' && p.images.length >= PROPERTY_MAX_IMAGES) {
      return refuse(`${propertyName(p)} ya tiene ${PROPERTY_MAX_IMAGES} fotos: reemplaza una.`)
    }
    const what =
      mode === 'replace'
        ? `reemplazar la foto ${position} (la original se conserva y se puede recuperar)`
        : mode === 'cover'
          ? 'dejarla de portada (las demás bajan un puesto)'
          : 'agregarla al final'
    const ratio = row.aspectRatio ?? ''
    const warn =
      ratio && ratio !== COPILOT_CATALOG_RATIO
        ? [
            `⚠️ La galería usa ${COPILOT_CATALOG_RATIO} y esta imagen es ${ratio}: con SÍ la guardo así; para ajustarla pídeme «pásala a ${COPILOT_CATALOG_RATIO}».`,
          ]
        : []
    return {
      ok: true,
      op: {
        kind: 'save_image',
        payload: {
          imageId: row.id,
          number: row.number,
          propertyId: p.id,
          mode,
          position: mode === 'replace' ? position : null,
          url: mode === 'replace' ? p.images[position - 1] : null,
          storageKey: row.storageKey,
          mime: row.mimeType ?? 'image/png',
        },
        summary: [
          `🖼️ Vista previa ${row.number} (${formatLabel(row.aspectRatio, row.width, row.height)}) en ${propertyName(p)}: ${what}`,
          'Quedará marcada como «editada con IA».',
          ...warn,
        ],
      },
    }
  },
  async execute(ctx, payload) {
    const id = String(payload.propertyId)
    const before = await ctx.scope.db.read((tx) => repo.findById(tx, id))
    if (!before) return '⚠️ No encontré el apartamento.'
    const position = Number(payload.position)
    if (payload.mode === 'replace' && before.images[position - 1] !== payload.url) {
      throw errors.conflict('las fotos cambiaron desde la propuesta. Pídemelo de nuevo.')
    }
    const tenantId = ctx.scope.auth.tenant.id
    const pic = await readImage(
      ctx.deps,
      tenantId,
      ctx.deps.storage.urlFor(String(payload.storageKey)),
    )
    if (!pic) throw errors.notFound('Vista previa')
    await assertStorageQuota(ctx.deps, ctx.scope, pic.data.byteLength)
    const ext = pic.mime.split('/')[1]?.replace('jpeg', 'jpg') ?? 'png'
    const up = await uploadSimple(
      ctx.deps,
      ctx.scope,
      new File([pic.data], `editada-con-ia-${payload.number}.${ext}`, { type: pic.mime }),
      'image',
    )
    const mediaId = up.media?.id ?? null
    if (mediaId) {
      // La foto queda marcada «editada con IA» y avisa si la moderación la marca (photo-results).
      await ctx.scope.db.run((tx) =>
        tx.update(propertyMedia).set({ aiEdited: true }).where(eq(propertyMedia.id, mediaId)),
      )
      await ctx.deps.data.withSystem((tx) =>
        tx
          .insert(copilotMedia)
          .values({
            mediaId,
            tenantId,
            memberId: ctx.member.id,
            memberName: ctx.member.name,
            chat: ctx.chat.chat,
            propertyTitle: before.title,
            position: 1,
            sourceRef: `preview:${String(payload.imageId)}`,
          })
          .onConflictDoNothing(),
      )
    }
    const images = [...before.images]
    const replaced = payload.mode === 'replace' ? (images[position - 1] ?? null) : null
    if (payload.mode === 'replace') images[position - 1] = up.url
    else if (payload.mode === 'cover') images.unshift(up.url)
    else images.push(up.url)
    await updateProperty(ctx.deps, ctx.scope, id, { images })
    await insertEvent(ctx.deps, {
      tenantId,
      imageId: String(payload.imageId),
      kind: 'saved',
      memberId: ctx.member.id,
      propertyId: id,
      mediaId,
      mode: String(payload.mode),
      position:
        payload.mode === 'replace' ? position : payload.mode === 'cover' ? 1 : images.length,
      savedUrl: up.url,
      replacedUrl: replaced,
    })
    const where =
      payload.mode === 'replace'
        ? `como foto ${position}`
        : payload.mode === 'cover'
          ? 'de portada'
          : 'al final'
    return `✅ Vista previa ${payload.number} guardada en ${bold(before.title)} ${where} (editada con IA).${replaced ? ' La original quedó guardada: «recupera la original de la foto N» la vuelve a poner.' : ''}`
  },
}

export const restorePhotoAction: ActionDef = {
  kind: 'restore_photo',
  description:
    '«Recupera la original»: vuelve a poner en un apartamento la foto que reemplazó una imagen guardada con IA (la versión con IA queda en el historial).',
  params: '{"property": "P1", "photo": 3}',
  async prepare(ctx, params): Promise<Prepared> {
    const p = await loadProperty(ctx, params.property, params.property_id)
    if (!p) return refuse('¿De cuál apartamento recupero la foto original?', 'not_found')
    const photo = Number(params.photo)
    const url = p.images[photo - 1]
    if (!url)
      return refuse(`${propertyName(p)} tiene ${p.images.length} fotos: dime cuál por su número.`)
    const [ev] = await ctx.deps.data.withSystem(
      (tx) =>
        tx
          .select()
          .from(copilotImageEvents)
          .where(
            and(
              eq(copilotImageEvents.tenantId, ctx.scope.auth.tenant.id),
              eq(copilotImageEvents.propertyId, p.id),
              eq(copilotImageEvents.kind, 'saved'),
              eq(copilotImageEvents.savedUrl, url),
            ),
          )
          .orderBy(desc(copilotImageEvents.createdAt))
          .limit(1),
      { readOnly: true },
    )
    if (!ev?.replacedUrl) {
      return refuse(
        `La foto ${photo} de ${propertyName(p)} no reemplazó a otra: no hay original que recuperar.`,
        'not_found',
      )
    }
    return {
      ok: true,
      op: {
        kind: 'restore_photo',
        payload: {
          propertyId: p.id,
          position: photo,
          url,
          original: ev.replacedUrl,
          imageId: ev.imageId,
        },
        summary: [
          `↩️ Foto ${photo} de ${propertyName(p)}: volver a poner la original (la versión con IA queda en el historial)`,
        ],
      },
    }
  },
  async execute(ctx, payload) {
    const id = String(payload.propertyId)
    const before = await ctx.scope.db.read((tx) => repo.findById(tx, id))
    if (!before) return '⚠️ No encontré el apartamento.'
    const position = Number(payload.position)
    if (before.images[position - 1] !== payload.url) {
      throw errors.conflict('las fotos cambiaron desde la propuesta. Pídemelo de nuevo.')
    }
    const images = [...before.images]
    images[position - 1] = String(payload.original)
    await updateProperty(ctx.deps, ctx.scope, id, { images })
    await insertEvent(ctx.deps, {
      tenantId: ctx.scope.auth.tenant.id,
      imageId: String(payload.imageId),
      kind: 'restored',
      memberId: ctx.member.id,
      propertyId: id,
      position,
      savedUrl: String(payload.original),
      replacedUrl: String(payload.url),
    })
    return `✅ Volví a poner la foto original como foto ${position} de ${bold(before.title)}.`
  },
}
