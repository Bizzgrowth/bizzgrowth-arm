import { Hono } from 'hono'
import pino from 'pino'
import { describe, expect, it } from 'vitest'
import { AppError, errors } from '../../src/lib/errors'
import { errorHandler, publicServerErrorMessage } from '../../src/middleware/error-handler'

/*
 * SEC-43: los 5xx de AppError devolvían su mensaje tal cual, con nombres de
 * variables de entorno (`EVOLUTION_API_URL / EVOLUTION_API_KEY`, `STRIPE_WEBHOOK_SECRET`…) o la
 * respuesta de un proveedor. Ahora el usuario ve un mensaje limpio y el detalle va al log.
 */
function appThrowing(err: Error) {
  const logged: string[] = []
  const logger = pino({ level: 'error' }, { write: (line: string) => void logged.push(line) })
  const app = new Hono()
  app.onError(errorHandler(logger))
  app.get('/x', () => {
    throw err
  })
  return { app, logged }
}

async function messageOf(err: Error) {
  const { app, logged } = appThrowing(err)
  const res = await app.request('/x')
  const body = (await res.json()) as { error: { code: string; message: string } }
  return { status: res.status, body, logged }
}

describe('mensajes de los 5xx sin detalles del servidor (SEC-43)', () => {
  it('quita los nombres de variables de entorno y conserva el sentido', async () => {
    const r = await messageOf(
      errors.notConfigured('Evolution API (EVOLUTION_API_URL / EVOLUTION_API_KEY)'),
    )
    expect(r.status).toBe(503)
    expect(r.body.error).toEqual({
      code: 'INTEGRATION_NOT_CONFIGURED',
      message: 'Evolution API no está configurado',
    })
    // El log sí guarda el detalle para quien opera el servidor.
    expect(r.logged.join('')).toContain('EVOLUTION_API_URL')
    expect(
      (await messageOf(errors.notConfigured('El webhook de Stripe (STRIPE_WEBHOOK_SECRET)'))).body
        .error.message,
    ).toBe('El webhook de Stripe no está configurado')
  })

  it('un nombre de variable suelto o la respuesta de un proveedor no se muestran', async () => {
    const bare = await messageOf(
      new AppError(503, 'INTEGRATION_NOT_CONFIGURED', 'WEB_INTERNAL_URL no está configurada'),
    )
    expect(bare.body.error.message).toBe('Esta función no está configurada en el servidor')
    const upstream = await messageOf(
      new AppError(
        502,
        'UPSTREAM_ERROR',
        'El proveedor de WhatsApp falló: 401 http://evo:8080 key=abc',
      ),
    )
    expect(upstream.body.error).toEqual({
      code: 'UPSTREAM_ERROR',
      message: 'El proveedor de WhatsApp falló',
    })
    expect(
      (await messageOf(new AppError(500, 'INTERNAL_ERROR', 'boom DATABASE_URL'))).body.error
        .message,
    ).toBe('Error interno del servidor')
  })

  it('los mensajes que ya eran limpios no cambian; los 4xx tampoco', async () => {
    expect(
      publicServerErrorMessage('SERVICE_UNAVAILABLE', 'El asistente de IA no está disponible'),
    ).toBe('El asistente de IA no está disponible')
    expect(
      publicServerErrorMessage('UPSTREAM_ERROR', 'El asistente de IA falló. Intenta de nuevo'),
    ).toBe('El asistente de IA falló. Intenta de nuevo')
    const conflict = await messageOf(errors.conflict('Ese slug (SLUG_X) ya existe'))
    expect(conflict.body.error.message).toBe('Ese slug (SLUG_X) ya existe')
  })
})
