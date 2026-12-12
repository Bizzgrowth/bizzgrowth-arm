import {
  ownerCreateSchema,
  propertyCreateSchema,
  propertyUpdateSchema,
} from '@inmobiliaria/contracts'
import { errors } from '../../../lib/errors'
import { assertPlanAllows } from '../../billing/guard'
import { createOwner } from '../../owners/service'
import * as repo from '../../properties/repo'
import { createProperty, updateProperty } from '../../properties/service'
import { bold } from '../format'
import { type FichaLink, fichaLinks, publicationLine } from '../links'
import type { MediaRef } from '../store'
import { failLine } from './fail'
import { uploadPhotos } from './photos'
import { NEW_PROPERTY } from './property'
import type { ActionCtx, PreparedOp } from './types'

/*
 * ejecución AGRUPADA de lo que toca publicaciones (un solo SÍ para varios cambios):
 *   1. propietario nuevo (si lo hay) con `createOwner`;
 *   2. publicación nueva con `createProperty` (validación, código PROP, moderación, outbox, Wasi);
 *   3. por apartamento, TODOS los datos (y el propietario) en UNA llamada a `updateProperty`
 *      (una transacción: se guarda todo o nada);
 *   4. después las fotos (descarga + `uploadSimple` como el panel) y la lista final en otra
 *      llamada a `updateProperty` (quitar, agregar, portada).
 * Devuelve las líneas del resultado; un error de un paso se informa y no deshace lo anterior.
 * «✅ Guardado» y «✅ Publicada» llevan el enlace de la ficha pública para validar (o por qué
 * no está publicada).
 */

const PROPERTY_KINDS = new Set([
  'create_property',
  'edit_property',
  'set_owner',
  'add_photos',
  'remove_photos',
  'set_cover',
])
export const isPropertyOp = (op: PreparedOp) => PROPERTY_KINDS.has(op.kind)

type Payload = Record<string, unknown>
const idOf = (p: Payload) => String(p.propertyId ?? NEW_PROPERTY)

export async function executePropertyOps(ctx: ActionCtx, ops: PreparedOp[]): Promise<string[]> {
  const lines: string[] = []
  const { deps, scope } = ctx
  const owners = new Map<string, string>()
  let linker: FichaLink | null = null
  const linkOf = async (p: { id: string; status: string }) => {
    linker ??= await fichaLinks(deps, scope.auth.tenant.slug)
    return publicationLine(linker, p)
  }
  // 1. Propietarios nuevos.
  for (const op of ops.filter((o) => o.kind === 'set_owner')) {
    const p = op.payload
    if (p.ownerId) owners.set(idOf(p), String(p.ownerId))
    else if (p.newOwner) {
      try {
        const o = await createOwner(scope, ownerCreateSchema.parse(p.newOwner))
        owners.set(idOf(p), o.id)
        lines.push(`✅ Propietario creado: ${o.name}`)
      } catch (err) {
        lines.push(`⚠️ ${await failLine(ctx, 'set_owner', err)} (${String(p.ownerName)})`)
      }
    }
  }
  // 2. Publicación nueva.
  let newId: string | null = null
  const create = ops.find((o) => o.kind === 'create_property')
  if (create) {
    try {
      const ownerId = owners.get(NEW_PROPERTY)
      const input = propertyCreateSchema.parse({
        ...(create.payload.fields as Payload),
        ...(ownerId ? { ownerId } : {}),
      })
      // Auditoría M7: lo mismo que `planGuard` de POST /v1/properties (plan y suscripción).
      await assertPlanAllows(deps, scope, 'properties')
      const detail = await createProperty(deps, scope, input)
      newId = detail.id
      lines.push(
        `✅ Publicada: ${bold(detail.title)}${detail.propertyCode ? ` (${detail.propertyCode})` : ''}`,
        await linkOf(detail),
      )
    } catch (err) {
      lines.push(`⚠️ ${await failLine(ctx, 'create_property', err)}`)
      lines.push('No hice nada más de esta propuesta (las fotos iban para la publicación nueva).')
      return lines
    }
  }
  const realId = (id: string) => (id === NEW_PROPERTY ? newId : id)
  // 3. Datos y propietario de cada apartamento existente, en una sola transacción.
  const changesBy = new Map<string, Payload>()
  for (const op of ops.filter((o) => o.kind === 'edit_property')) {
    const id = idOf(op.payload)
    changesBy.set(id, { ...(changesBy.get(id) ?? {}), ...(op.payload.changes as Payload) })
  }
  for (const [id, ownerId] of owners) {
    if (id === NEW_PROPERTY) continue
    changesBy.set(id, { ...(changesBy.get(id) ?? {}), ownerId })
  }
  for (const [id, changes] of changesBy) {
    try {
      const d = await updateProperty(deps, scope, id, propertyUpdateSchema.parse(changes))
      lines.push(`✅ Guardado: ${bold(d.title)}`, await linkOf(d))
    } catch (err) {
      lines.push(`⚠️ ${await failLine(ctx, 'edit_property', err)}`)
    }
  }
  // 4. Fotos.
  const photoOps = ops.filter((o) => ['add_photos', 'remove_photos', 'set_cover'].includes(o.kind))
  const byProperty = new Map<string, PreparedOp[]>()
  for (const op of photoOps) {
    const id = realId(idOf(op.payload))
    if (id) byProperty.set(id, [...(byProperty.get(id) ?? []), op])
  }
  for (const [id, list] of byProperty) lines.push(...(await applyPhotos(ctx, id, list)))
  return lines
}

/** ¿Las fotos de la propuesta siguen en la posición que la persona vio? (auditoría M3) */
function samePhotos(images: string[], op: PreparedOp): boolean {
  const urls = op.payload.urls as string[] | undefined
  if (!urls) return true
  const nums = (op.payload.positions ?? op.payload.order) as number[]
  return nums.every((n, i) => images[n - 1] === urls[i])
}

async function applyPhotos(ctx: ActionCtx, id: string, list: PreparedOp[]): Promise<string[]> {
  const before = await ctx.scope.db.read((tx) => repo.findById(tx, id))
  if (!before) return ['⚠️ No encontré el apartamento para las fotos.']
  if (!list.every((op) => samePhotos(before.images, op))) {
    const err = errors.conflict(
      'las fotos cambiaron desde la propuesta (alguien las quitó o reordenó). Pídeme de nuevo «muéstrame las fotos» y dime los números.',
    )
    return [`⚠️ ${await failLine(ctx, 'add_photos', err)}`]
  }
  let images = [...before.images]
  const removes = list.flatMap((o) =>
    o.kind === 'remove_photos' ? (o.payload.positions as number[]) : [],
  )
  const removed = new Set(removes.map((n) => before.images[n - 1]).filter(Boolean))
  images = images.filter((u) => !removed.has(u))
  const cover = list.find((o) => o.kind === 'set_cover')
  if (cover) {
    // Las nombradas primero (en ese orden); las demás después, en su orden de antes.
    const order = (cover.payload.order as number[] | undefined) ?? [Number(cover.payload.position)]
    const first = order.map((n) => before.images[n - 1]).filter((u): u is string => !!u)
    const chosen = first.filter((u) => images.includes(u))
    images = [...chosen, ...images.filter((u) => !chosen.includes(u))]
  }
  const lines: string[] = []
  const add = list.find((o) => o.kind === 'add_photos')
  if (add) {
    const media = add.payload.media as MediaRef[]
    const { urls, problems } = await uploadPhotos(ctx, media, before.title)
    // «Reemplazar» sin ninguna foto nueva no deja el apartamento sin fotos.
    if (add.payload.replace && urls.length) images = []
    images = add.payload.cover ? [...urls, ...images] : [...images, ...urls]
    const kept = add.payload.replace && !urls.length ? ' Dejé las fotos que tenía.' : ''
    lines.push(
      urls.length === media.length
        ? `📷 Fotos agregadas: ${urls.length}`
        : `⚠️ Fotos agregadas: ${urls.length} de ${media.length}. ${problems.join(' ')}${kept}`,
    )
  }
  if (images.join('\n') === before.images.join('\n')) return lines
  try {
    await updateProperty(ctx.deps, ctx.scope, id, { images })
    if (removed.size) lines.push(`🗑️ Fotos quitadas: ${removed.size}`)
    if (cover) lines.push('⭐ Orden de las fotos actualizado')
  } catch (err) {
    lines.push(`⚠️ ${await failLine(ctx, 'add_photos', err)}`)
  }
  return lines
}
