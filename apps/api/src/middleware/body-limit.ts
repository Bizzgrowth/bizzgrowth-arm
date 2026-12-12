import type { MiddlewareHandler } from 'hono'
import { bodyLimit as honoBodyLimit } from 'hono/body-limit'
import { AppError } from '../lib/errors'

/** "1 MB", "32 KB"… (los límites pequeños no se redondean a "0 MB"). */
const sizeLabel = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${Math.round(bytes / 1024 / 1024)} MB` : `${Math.round(bytes / 1024)} KB`

/** Límite de tamaño del cuerpo con error uniforme 413 PAYLOAD_TOO_LARGE. */
export function bodyLimit(maxBytes: number): MiddlewareHandler {
  return honoBodyLimit({
    maxSize: maxBytes,
    onError: () => {
      throw new AppError(
        413,
        'PAYLOAD_TOO_LARGE',
        `El contenido supera el máximo permitido (${sizeLabel(maxBytes)})`,
      )
    },
  })
}
