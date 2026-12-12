import type { ValidationTargets } from 'hono'
import { validator } from 'hono/validator'
import type { z } from 'zod'
import { errors } from '../lib/errors'

/** Convierte los issues de Zod al formato público `{ path, message, code }`. */
export function zodIssues(error: z.ZodError) {
  return error.issues.map((i) => ({
    path: i.path.map((p) => (typeof p === 'symbol' ? String(p) : p)),
    message: i.message,
    code: i.code,
  }))
}

/**
 * Validador Zod para Hono con error uniforme (400 VALIDATION_ERROR + `details` = issues).
 *   app.post('/x', validate('json', schema), (c) => { const body = c.req.valid('json') })
 * Los datos validados quedan tipados con la SALIDA del esquema (defaults/transforms aplicados).
 */
export function validate<T extends keyof ValidationTargets, S extends z.ZodType>(
  target: T,
  schema: S,
) {
  return validator(target, async (value): Promise<z.output<S>> => {
    const result = await schema.safeParseAsync(value)
    if (!result.success) throw errors.validation('Datos inválidos', zodIssues(result.error))
    return result.data
  })
}
