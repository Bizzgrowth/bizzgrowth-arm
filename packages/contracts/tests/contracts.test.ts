import { describe, expect, it } from 'vitest'
import { apiErrorSchema, fail, healthSchema, isApiErrorBody, ok } from '../src/index'

describe('contratos', () => {
  it('construye respuestas ok y error uniformes', () => {
    expect(ok({ a: 1 })).toEqual({ success: true, data: { a: 1 } })
    const err = fail('NOT_FOUND', 'No existe')
    expect(apiErrorSchema.parse(err)).toEqual(err)
  })

  it('valida el esquema de salud', () => {
    const sample = {
      status: 'ok',
      service: 'api',
      version: '2.0.0',
      uptimeSeconds: 1,
      checks: { db: 'ok' },
    }
    expect(healthSchema.parse(sample)).toEqual(sample)
    expect(healthSchema.safeParse({ status: 'x' }).success).toBe(false)
  })

  it('isApiErrorBody coincide con apiErrorSchema', () => {
    const samples: unknown[] = [
      fail('X', 'mensaje'),
      fail('X', 'mensaje', { campo: 1 }),
      { success: false, error: { code: 1, message: 'x' } },
      { success: true, data: 1 },
      { success: false },
      null,
      'texto',
    ]
    for (const s of samples) expect(isApiErrorBody(s)).toBe(apiErrorSchema.safeParse(s).success)
  })
})
