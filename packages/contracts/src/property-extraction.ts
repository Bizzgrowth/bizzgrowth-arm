import { z } from 'zod'
import { OPERATION_TYPES, PROPERTY_TYPES } from './enums'

/*
 * "Extraer datos con IA" del formulario de propiedad.
 *   POST /v1/properties/extract   PropertyExtractInput → PropertyExtraction  (properties:write)
 * La API reenvía el texto al servicio de IA (`POST /extract-property`, docs/api/ai-service.md
 * A.5) y devuelve SOLO los campos detectados y válidos, en camelCase (lo que no encaja se
 * descarta en vez de fallar). Errores: 503 INTEGRATION_NOT_CONFIGURED (IA sin configurar),
 * 400 BAD_REQUEST (la IA no entendió el texto), 502 UPSTREAM_ERROR, 429 (límite por usuario).
 * Sesión de usuario; no disponible con API key (consume IA).
 */

export const PROPERTY_EXTRACT_MAX_CHARS = 10_000

export const propertyExtractInputSchema = z.object({
  text: z
    .string()
    .trim()
    .min(10, 'Pega una descripción más completa (mínimo 10 caracteres)')
    .max(PROPERTY_EXTRACT_MAX_CHARS, `Máximo ${PROPERTY_EXTRACT_MAX_CHARS} caracteres`),
})
export type PropertyExtractInput = z.infer<typeof propertyExtractInputSchema>

const amount = z.number().nonnegative().max(1e13)

export const propertyExtractionSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  description: z.string().min(1).max(10_000).optional(),
  propertyType: z.enum(PROPERTY_TYPES).optional(),
  operationType: z.enum(OPERATION_TYPES).optional(),
  price: amount.optional(),
  rentPrice: amount.positive().optional(),
  adminFee: amount.optional(),
  city: z.string().min(1).max(120).optional(),
  state: z.string().min(1).max(120).optional(),
  zone: z.string().min(1).max(120).optional(),
  bedrooms: z.number().int().min(0).max(100).optional(),
  bathrooms: z.number().min(0).max(99).optional(),
  parkingSpots: z.number().int().min(0).max(100).optional(),
  totalArea: z.number().positive().max(99_999_999).optional(),
  builtArea: z.number().positive().max(99_999_999).optional(),
  stratum: z.number().int().min(1).max(6).optional(),
  /** Solo claves conocidas de `AMENITY_LABELS`. */
  amenities: z.array(z.string().min(1).max(60)).max(60).optional(),
})
export type PropertyExtraction = z.infer<typeof propertyExtractionSchema>
