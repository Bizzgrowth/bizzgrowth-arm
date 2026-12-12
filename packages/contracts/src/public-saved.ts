import { z } from 'zod'
import { queryListSchema, uuidSchema } from './common'
import { portalPropertyPageSchema } from './public-catalog'

/*
 * "Guardados" del portal público: favoritos SIN cuenta. La lista vive solo en el navegador
 * (`localStorage`); la API solo confirma cuáles siguen publicados.
 *   GET /public/portal/saved?ids=<uuid>,<uuid>  → PortalSavedResult
 * Devuelve SOLO los activos, aprobados por moderación, completos y de inmobiliarias con el
 * catálogo publicado (mismos filtros y mismo mapeo que las tarjetas del portal; precio nulo si la
 * inmobiliaria lo oculta). Lo que no viene ya no está disponible: la web no lo enlaza ni pinta
 * datos guardados de él más allá de la instantánea mínima (título, zona, ciudad, portada).
 */

/** Máximo de guardados por navegador (y de ids por consulta). */
export const SAVED_MAX = 100

export const portalSavedQuerySchema = z.object({
  ids: queryListSchema(uuidSchema)
    .refine((ids) => ids.length > 0, 'Indica al menos un inmueble')
    .refine((ids) => ids.length <= SAVED_MAX, `Máximo ${SAVED_MAX} inmuebles`),
})
export type PortalSavedQuery = z.infer<typeof portalSavedQuerySchema>

export const portalSavedResultSchema = z.object({
  /** Los que siguen publicados (sin orden garantizado: la web ordena por fecha de guardado). */
  items: portalPropertyPageSchema.shape.items,
})
export type PortalSavedResult = z.infer<typeof portalSavedResultSchema>
