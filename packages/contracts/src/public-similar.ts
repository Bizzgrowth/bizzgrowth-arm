import { z } from 'zod'
import { uuidSchema } from './common'
import { portalPropertyPageSchema } from './public-catalog'

/*
 * "Inmuebles similares" de la ficha pública:
 *   GET /public/catalog/:slug/properties/:id/similar → PublicSimilar
 * Hasta PUBLIC_SIMILAR_LIMIT inmuebles de la MISMA inmobiliaria (nunca de otra), sin el propio y
 * solo publicables (mismos filtros que el catálogo). Orden por parecido: operación, tipo, ciudad,
 * zona, precio ±30 % (canon en arriendo) y habitaciones ±1; si no hay suficientes iguales, se
 * completa con los más cercanos. Si la inmobiliaria oculta los precios (SEC-11) el precio no
 * cuenta para el orden y sale `null`. Inmueble inexistente o no publicable = el mismo 404 de la
 * ficha. Ítems con la forma de las tarjetas del portal (miniatura, `galleryThumbs`, inmobiliaria).
 */

export const PUBLIC_SIMILAR_LIMIT = 6

/** Margen de precio (±) para considerar "precio parecido". */
export const PUBLIC_SIMILAR_PRICE_MARGIN = 0.3

export const publicSimilarParamSchema = z.object({
  slug: z.string().trim().toLowerCase().min(1).max(63),
  id: uuidSchema,
})

export const publicSimilarSchema = z.object({
  items: portalPropertyPageSchema.shape.items.max(PUBLIC_SIMILAR_LIMIT),
})
export type PublicSimilar = z.infer<typeof publicSimilarSchema>
