import { type PublicApiOperation, publicApiBodySchema } from '@inmobiliaria/contracts'
import type { Context } from 'hono'
import type { AppEnv } from '../context'
import { errors } from '../lib/errors'

/*
 * Cuerpos ESTRICTOS con API key ("API keys también estrictas"): un campo que la
 * operación pública no declara (también dentro de objetos anidados) responde 400
 * VALIDATION_ERROR "Campo no reconocido: x" en vez de descartarse en silencio, tal como lo
 * documenta el OpenAPI (`additionalProperties: false`). Solo se miran las claves desconocidas:
 * el resto de la validación la hace la ruta con su propio esquema (mismos mensajes que el panel).
 * Hono guarda el cuerpo leído, así que el validador de la ruta lo vuelve a leer sin costo.
 */
export async function assertStrictPublicBody(
  c: Context<AppEnv>,
  op: PublicApiOperation,
): Promise<void> {
  const schema = publicApiBodySchema(op)
  if (!schema) return
  if (!(c.req.header('content-type') ?? '').includes('application/json')) return
  let body: unknown
  try {
    body = await c.req.json()
  } catch {
    return // JSON mal formado: lo responde el validador de la ruta (400 uniforme).
  }
  const result = schema.safeParse(body)
  if (result.success) return
  const unknown = result.error.issues.filter((i) => i.code === 'unrecognized_keys')
  if (unknown.length === 0) return
  const details = unknown.map((i) => ({
    path: i.path.map((p) => (typeof p === 'symbol' ? String(p) : p)),
    message: i.message,
    code: i.code,
  }))
  throw errors.validation(unknown[0]?.message ?? 'Datos inválidos', details)
}
