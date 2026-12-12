import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { ProviderError } from '../../../src/integrations/whatsapp'
import { AppError, errors } from '../../../src/lib/errors'
import { describeError, reportFailure } from '../../../src/modules/copilot/errors'

/* clasificación de errores del copiloto y mensaje para la persona (sin detalles internos). */

function fakeDeps() {
  const logs: unknown[] = []
  const inserted: unknown[] = []
  const deps = {
    logger: {
      warn: vi.fn((o: unknown) => logs.push(o)),
      error: vi.fn((o: unknown) => logs.push(o)),
    },
    data: {
      withSystem: async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({ insert: () => ({ values: async (v: unknown) => inserted.push(v) }) }),
    },
  }
  return { deps: deps as unknown as Parameters<typeof reportFailure>[0], logs, inserted }
}

describe('describeError', () => {
  it('clasifica los errores de los servicios', () => {
    const zod = z.object({ price: z.number().positive('El precio debe ser mayor que 0') })
    const parsed = zod.safeParse({ price: -1 })
    expect(describeError(parsed.error)).toEqual({
      code: 'validation',
      message: 'El precio debe ser mayor que 0',
    })
    expect(describeError(errors.notFound('Propiedad')).code).toBe('not_found')
    expect(describeError(errors.forbidden()).code).toBe('permission')
    expect(describeError(errors.conflict('La conversación ya la atiende Ana')).code).toBe(
      'conflict',
    )
    expect(describeError(new AppError(409, 'WINDOW_CLOSED', 'cerrada')).code).toBe('window_closed')
    expect(describeError(new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'formato')).code).toBe(
      'photo_rejected',
    )
    expect(describeError(new ProviderError('upstream', 'x', 503)).code).toBe('send_failed')
  })

  it('lo inesperado: mensaje genérico con referencia; el registro guarda el detalle', async () => {
    const failure = describeError(new TypeError('cannot read x of undefined'))
    expect(failure.code).toBe('unexpected')
    expect(failure.ref).toMatch(/^[0-9a-f]{8}$/)
    const { deps, logs, inserted } = fakeDeps()
    const text = await reportFailure(
      deps,
      'tenant-1',
      failure,
      { stage: 'turn' },
      new TypeError('boom'),
    )
    expect(text).toContain(`ref. ${failure.ref}`)
    expect(text).not.toContain('boom')
    expect(JSON.stringify(logs)).toContain('boom')
    expect(inserted[0]).toMatchObject({
      step: 'copilot_error',
      details: { code: 'unexpected', ref: failure.ref, stage: 'turn' },
    })
  })
})
