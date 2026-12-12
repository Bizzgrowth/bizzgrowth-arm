import {
  type PropertyAssistantMediaLimit,
  propertyAssistantMediaLimitSchema,
} from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api-client'
import { queryKeys } from '@/lib/query-keys'
import { STALE_TIMES } from '@/lib/stale-times'

/*
 * Fotos y videos que el asistente puede enviar por WhatsApp (selección ordenada, elegida
 * por quien publica). Reglas puras compartidas por el formulario y la ficha; la API las vuelve a
 * imponer (subconjunto de la propiedad, sin repetidos y tope de la inmobiliaria).
 */

/** Tope por defecto si aún no llegó el de la inmobiliaria (el mismo valor del asistente). */
export const DEFAULT_LIMIT: PropertyAssistantMediaLimit = { max: 10, perReply: 3 }

/** Tope de la inmobiliaria (nodo Búsqueda del asistente) y de a cuántas salen por respuesta. */
export function useAssistantMediaLimit(): PropertyAssistantMediaLimit {
  const q = useQuery({
    queryKey: [...queryKeys.properties.all, 'assistant-media-limit'] as const,
    // Sin `signal`: es un número pequeño; cancelarlo al desmontar no ahorra nada.
    queryFn: () =>
      api.get('/v1/properties/assistant-media-limit', {
        schema: propertyAssistantMediaLimitSchema,
      }),
    staleTime: STALE_TIMES.default,
  })
  return q.data ?? DEFAULT_LIMIT
}

/** Solo lo que sigue en la propiedad, sin repetir, en el orden elegido. */
export function keepOwn(selection: readonly string[], images: string[], videos: string[]) {
  const own = new Set([...images, ...videos])
  return [...new Set(selection)].filter((u) => own.has(u))
}

/** Marca o desmarca un archivo (al final de la lista); no pasa del tope. */
export function toggleSelection(selection: readonly string[], url: string, max: number) {
  if (selection.includes(url)) return selection.filter((u) => u !== url)
  return selection.length >= max ? [...selection] : [...selection, url]
}

/** «Elegir automáticamente las primeras N»: fotos en su orden (la portada primero). */
export function autoPick(images: string[], max: number) {
  return images.slice(0, max)
}

/** Tramos en los que le llegan al cliente (el primero con la ficha; los demás al pedir «más»). */
export function replyBatches<T>(items: readonly T[], perReply: number): T[][] {
  if (perReply <= 0) return []
  const out: T[][] = []
  for (let i = 0; i < items.length; i += perReply) out.push(items.slice(i, i + perReply))
  return out
}
