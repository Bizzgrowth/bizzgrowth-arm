import { z } from 'zod'

/*
 * Imágenes editables (logo del tenant y avatar del usuario).
 *
 * El navegador recorta/encuadra la imagen con el editor y sube DOS archivos en el mismo
 * multipart: `file` (resultado final, cuadrado y liviano, lo que se muestra en la app) y
 * `source` (la imagen original, reducida a ≤ 2048 px) junto con `crop` (JSON con el encuadre).
 * Guardar el original permite volver a ajustar la imagen sin perder calidad.
 *   - Sin `source` ni `crop`: el archivo se usa tal cual (p. ej. un SVG) y es su propio original.
 *   - Con `crop` y sin `source`: re-encuadre del original ya guardado (no se vuelve a subir).
 */

/**
 * Encuadre en porcentajes del original (como los entrega el editor). Puede salirse de 0–100
 * cuando la imagen se aleja para que quepa completa (logo con márgenes transparentes).
 */
export const imageCropSchema = z.object({
  x: z.number().min(-500).max(500),
  y: z.number().min(-500).max(500),
  width: z.number().positive().max(1000),
  height: z.number().positive().max(1000),
  /** Rotación en grados. */
  rotation: z.number().min(-360).max(360).default(0),
})
export type ImageCrop = z.infer<typeof imageCropSchema>

/** Lado (px) del resultado final que genera el editor. */
export const EDITED_IMAGE_SIZE = 512
/** Lado mayor (px) al que se reduce el original antes de subirlo. */
export const IMAGE_SOURCE_MAX_SIDE = 2048
/** Máximo del original ya reducido que acepta la API. */
export const IMAGE_SOURCE_MAX_BYTES = 8 * 1024 * 1024
/** Máximo del archivo que el usuario puede elegir en el navegador (luego se reduce). */
export const IMAGE_PICK_MAX_BYTES = 30 * 1024 * 1024
/** Tipos de imagen que el editor puede abrir (el navegador debe poder decodificarlos). */
export const EDITABLE_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
] as const
