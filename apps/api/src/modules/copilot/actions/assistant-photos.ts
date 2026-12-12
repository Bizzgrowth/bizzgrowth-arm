import { propertyUpdateSchema } from '@inmobiliaria/contracts'
import { errors } from '../../../lib/errors'
import { assistantMediaMax } from '../../properties/assistant-media'
import * as repo from '../../properties/repo'
import { updateProperty } from '../../properties/service'
import { type PropertyRow, propertyName } from '../format'
import { loadProperty } from './property'
import { propertyGuard } from './property-guard'
import { CHANGED_MEANWHILE } from './settings-base'
import { same } from './settings-fields'
import { type ActionDef, type Prepared, type QueryDef, type QueryResult, refuse } from './types'

/*
 * «FOTOS PARA WHATSAPP» de un apartamento por el copiloto (; en el panel: ficha › «Fotos
 * para WhatsApp», `properties.assistant_media`). Son las que el Empleado IA les envía a los CLIENTES
 * (`messaging/assistant-media.ts`); sin selección envía solo la portada. Consultar (sin SÍ) y elegir,
 * agregar, quitar u ordenar por NÚMERO de foto (el de «muéstrame las fotos»: 1 = portada) con
 * propuesta + SÍ, el MISMO permiso (`properties:write`) y el MISMO servicio del panel
 * (`updateProperty` con `assistantMedia`: tope de la inmobiliaria, limpieza y auditoría). Los videos
 * de la selección se conservan (se eligen en el panel).
 */

const MODES = ['set', 'add', 'remove', 'clear'] as const
type Mode = (typeof MODES)[number]

const numbersOf = (v: unknown): number[] =>
  [...new Set((Array.isArray(v) ? v : [v]).map(Number))].filter((n) => Number.isInteger(n) && n > 0)

/** La selección actual: números de foto (en su orden) y las URL de los videos elegidos. */
function selectionOf(p: PropertyRow) {
  const photos = p.assistantMedia
    .filter((u) => p.images.includes(u))
    .map((u) => p.images.indexOf(u) + 1)
  const videos = p.assistantMedia.filter((u) => p.videos.includes(u))
  return { photos, videos }
}

const list = (nums: number[]) => (nums.length ? nums.join(', ') : '(ninguna)')

/** Selección nueva (URL) a partir de la actual: los videos elegidos se conservan salvo `clear`. */
function applyMode(current: string[], videos: string[], mode: Mode, urls: string[]): string[] {
  const keepVideos = current.filter((u) => videos.includes(u))
  const photos = current.filter((u) => !videos.includes(u))
  if (mode === 'clear') return []
  const next =
    mode === 'set'
      ? urls
      : mode === 'add'
        ? [...new Set([...photos, ...urls])]
        : photos.filter((u) => !urls.includes(u))
  return [...new Set(next), ...keepVideos]
}

/** Lo que ya aplicó cada confirmación por apartamento (varias operaciones en una propuesta). */
const appliedHere = new WeakMap<object, Map<string, string[]>>()

export const assistantPhotosQuery: QueryDef = {
  kind: 'assistant_photos',
  level: 'query',
  description:
    '«Fotos para WhatsApp» de UN apartamento: cuáles fotos (por número, 1 = portada) les envía el Empleado IA a los CLIENTES y en qué orden. Para «¿qué fotos le manda la IA a los clientes del 101?».',
  params: '{"property": "P1"}',
  async run(ctx, params): Promise<QueryResult> {
    const p = await loadProperty(ctx, params.property, params.property_id)
    if (!p) {
      return {
        ok: false,
        reply: '¿De cuál apartamento me hablas? No lo encontré.',
        code: 'not_found',
      }
    }
    const { photos, videos } = selectionOf(p)
    const max = await assistantMediaMax(ctx.deps.data, ctx.scope.auth.tenant.id)
    const lines = [`🖼️ *Fotos para WhatsApp* de ${propertyName(p)}`]
    if (photos.length || videos.length) {
      lines.push(
        `El Empleado IA les envía a los clientes ${photos.length === 1 ? 'la foto' : 'estas fotos, en este orden'}: *${list(photos)}* (de ${p.images.length}).`,
      )
      if (videos.length) lines.push(`Y ${videos.length} video(s) elegido(s) en la plataforma.`)
    } else {
      lines.push(
        `No tiene fotos elegidas: el Empleado IA solo envía la portada (foto 1) y el enlace de la ficha. Tiene ${p.images.length} foto(s).`,
      )
    }
    lines.push(
      `Puedes elegir hasta ${max}. Para verlas: «muéstrame la 3». Para cambiarlas: «que mande solo la 1, 3 y 7».`,
    )
    return {
      ok: true,
      text: lines.join('\n'),
      log: `(Le mostré las fotos para WhatsApp de ${p.title}: ${list(photos)}.)`,
    }
  },
}

export const setAssistantPhotos: ActionDef = {
  kind: 'set_assistant_photos',
  description:
    'Elegir las «Fotos para WhatsApp» de un apartamento (las que el Empleado IA les envía a los CLIENTES), por número de foto (1 = portada): mode set = exactamente esas y en ese orden (también para ordenar: «primero la 7»), add = sumarlas al final, remove = quitarlas, clear = ninguna (solo envía la portada). Quitar y ordenar a la vez = UNA sola operación mode set con la lista final. No cambia las fotos de la publicación.',
  params: '{"property": "P1", "mode": "set" | "add" | "remove" | "clear", "photos": [1, 3, 7]}',
  async prepare(ctx, params): Promise<Prepared> {
    const p = await loadProperty(ctx, params.property, params.property_id)
    if (!p) return refuse('¿De cuál apartamento cambio las fotos para WhatsApp?', 'not_found')
    const ask = await propertyGuard(ctx, p, 'set_assistant_photos', params)
    if (ask) return ask
    const mode: Mode = MODES.includes(params.mode as Mode) ? (params.mode as Mode) : 'set'
    const nums = numbersOf(params.photos)
    if (mode !== 'clear' && (!nums.length || nums.some((n) => n > p.images.length))) {
      return refuse(
        `${propertyName(p)} tiene ${p.images.length} fotos: dime cuáles por su número (1 = portada; «muéstrame las fotos» te dice cuántas hay).`,
      )
    }
    const { photos, videos } = selectionOf(p)
    const urls = nums.map((n) => p.images[n - 1] as string)
    const selection = applyMode(p.assistantMedia, p.videos, mode, urls)
    const next = selection.filter((u) => p.images.includes(u)).map((u) => p.images.indexOf(u) + 1)
    if (same(selection, p.assistantMedia)) {
      return {
        ok: false,
        reply: `Ya está así: el Empleado IA envía las fotos ${list(photos)} de ${propertyName(p)}.`,
        code: 'validation',
        noChange: true,
      }
    }
    const max = await assistantMediaMax(ctx.deps.data, ctx.scope.auth.tenant.id)
    if (selection.length > max) {
      return refuse(
        `Puedes elegir hasta ${max} fotos o videos para enviar por WhatsApp (quedarían ${selection.length}).`,
      )
    }
    return {
      ok: true,
      op: {
        kind: 'set_assistant_photos',
        // Auditoría M3: lo que la persona VIO; si cambia antes del SÍ, no se toca nada.
        payload: { propertyId: p.id, mode, urls, selection, before: p.assistantMedia },
        summary: [
          `🖼️ *Fotos para WhatsApp* de ${propertyName(p)} (las que el Empleado IA les envía a los clientes):`,
          `• Fotos: ${list(photos)} → *${list(next)}*`,
          ...(videos.length && mode !== 'clear'
            ? [`(Los ${videos.length} video(s) elegidos se mantienen.)`]
            : []),
          ...(selection.length
            ? []
            : ['(Sin selección: solo enviará la portada y el enlace de la ficha.)']),
        ],
      },
    }
  },
  async execute(ctx, payload) {
    const id = String(payload.propertyId)
    const p = await ctx.scope.db.read((tx) => repo.findById(tx, id))
    if (!p) throw errors.notFound('Apartamento')
    let selection = payload.selection as string[]
    if (!same(p.assistantMedia, payload.before)) {
      // Otra operación de ESTA misma propuesta ya la cambió («quita la 2 y agrega la 5»): se aplica
      // sobre lo que dejó. Si la cambió alguien más (panel), no se toca nada (auditoría M3).
      if (!same(p.assistantMedia, appliedHere.get(ctx)?.get(id))) {
        throw errors.conflict(CHANGED_MEANWHILE)
      }
      selection = applyMode(
        p.assistantMedia,
        p.videos,
        payload.mode as Mode,
        payload.urls as string[],
      )
    }
    const input = propertyUpdateSchema.parse({ assistantMedia: selection })
    const saved = await updateProperty(ctx.deps, ctx.scope, id, input)
    const done = appliedHere.get(ctx) ?? new Map<string, string[]>()
    done.set(id, saved.assistantMedia)
    appliedHere.set(ctx, done)
    const nums = saved.assistantMedia
      .filter((u) => saved.images.includes(u))
      .map((u) => saved.images.indexOf(u) + 1)
    return `✅ Fotos para WhatsApp de ${propertyName(p)}: ${nums.length ? list(nums) : 'solo la portada'}.`
  },
}
