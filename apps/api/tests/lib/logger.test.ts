import { describe, expect, it } from 'vitest'
import { createLogger } from '../../src/lib/logger'

/*
 * SEC-34: la redacción de pino solo cubría `*.password`, `*.token` y dos
 * cabeceras. Ahora también secretos, API keys, contraseñas anidadas, `authorization` y las
 * cabeceras que los clientes HTTP adjuntan al error (`err.config.headers`).
 */
function capture() {
  const lines: string[] = []
  const logger = createLogger({ LOG_LEVEL: 'info', NODE_ENV: 'test' }, 'api', {
    write: (line: string) => void lines.push(line),
  })
  return { logger, text: () => lines.join('') }
}

describe('redacción de secretos en el log (SEC-34)', () => {
  it('no escribe secretos, claves ni credenciales anidadas', () => {
    const { logger, text } = capture()
    logger.info(
      {
        integration: { secret: 'whsec_SECRETO1', apiKey: 'imb_CLAVE2', api_key: 'AIzaCLAVE3' },
        smtp: { config: { password: 'CONTRASENA4' }, pass: 'CONTRASENA5' },
        call: { authorization: 'Bearer TOKEN6', headers: { authorization: 'Bearer TOKEN7' } },
        oauth: { accessToken: 'TOKEN8', refreshToken: 'TOKEN9' },
        err: { message: 'falló', config: { headers: { Authorization: 'Bearer TOKEN10' } } },
        req: { headers: { 'x-bot-turn': 'bt1.TURNO11', cookie: 'inmo.session=COOKIE12' } },
      },
      'prueba',
    )
    const out = text()
    for (const leaked of [
      'SECRETO1',
      'CLAVE2',
      'CLAVE3',
      'CONTRASENA4',
      'CONTRASENA5',
      'TOKEN6',
      'TOKEN7',
      'TOKEN8',
      'TOKEN9',
      'TOKEN10',
      'TURNO11',
      'COOKIE12',
    ]) {
      expect(out, leaked).not.toContain(leaked)
    }
    // Lo que no es secreto se sigue viendo.
    expect(out).toContain('"msg":"prueba"')
    expect(out).toContain('falló')
  })
})
