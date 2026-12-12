import type { DataAccess } from '../../db/tenant'
import { errors } from '../../lib/errors'
import { getPublishedAssistantConfig } from '../assistant/runtime'

/*
 * fotos y videos que el asistente puede enviar por WhatsApp (`properties.assistant_media`).
 *
 *  - El tope de la selección es de la inmobiliaria (nodo Búsqueda del asistente,
 *    `assistant_media_max`, 10 por defecto), no del código: se lee de la versión PUBLICADA.
 *  - La selección siempre queda dentro de las fotos/videos de la propiedad: lo que no está se
 *    descarta en silencio (el trigger de 0338 hace lo mismo en la base, para cualquier camino).
 *  - Se lee con el contexto del sistema (como el pipeline): cualquier rol que edita o ve
 *    propiedades necesita el número, aunque no pueda abrir el módulo del asistente (solo admin).
 */

export type AssistantMediaData = Pick<DataAccess, 'withTenant'>

/** Cuántos archivos puede elegir quien publica (nodo Búsqueda publicado). */
export async function assistantMediaMax(data: AssistantMediaData, tenantId: string) {
  return (await assistantMediaLimit(data, tenantId)).max
}

/** El tope y de a cuántos salen por respuesta (mín. de fotos por propiedad y por respuesta). */
export async function assistantMediaLimit(data: AssistantMediaData, tenantId: string) {
  const { search } = (await getPublishedAssistantConfig(data, tenantId)).config.nodes
  return {
    max: search.assistant_media_max,
    perReply: Math.min(search.media_per_property, search.media_per_turn),
  }
}

/** Selección sin repetidos y solo con archivos de la propiedad, en el orden pedido. */
export function cleanAssistantMedia(selection: string[], images: string[], videos: string[]) {
  const own = new Set([...images, ...videos])
  return [...new Set(selection)].filter((u) => own.has(u))
}

/** 400 (validación) si la selección, ya limpia, pasa del tope de la inmobiliaria. */
export function assertAssistantMediaMax(selection: string[], max: number) {
  if (selection.length <= max) return
  const message = `Puedes elegir hasta ${max} fotos o videos para enviar por WhatsApp.`
  throw errors.validation(message, [{ path: ['assistantMedia'], message }])
}
