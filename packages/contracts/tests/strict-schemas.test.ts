import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  hasSomeKey,
  INTEGRATION_KINDS,
  integrationUpdateSchema,
  leadUpdateSchema,
  NOTHING_TO_UPDATE,
  NOTHING_TO_UPDATE_CHECK,
  notificationSettingsPatchSchema,
  patchSchemaOf,
  publicSettingsPatchSchema,
  strictDeep,
  tenantUpdateSchema,
  workingHoursPatchSchema,
} from '../src'

/*
 * los esquemas ESTRICTOS rechazan las claves que no declaran (también anidadas) con
 * `unrecognized_keys` ("Campo no reconocido: x") en vez de descartarlas en silencio, y un
 * parche que solo trae claves desconocidas NO responde el engañoso "Nada que actualizar".
 */

type Issue = { code: string; path: PropertyKey[]; message: string; keys?: string[] }
const issuesOf = (schema: z.ZodType, value: unknown): Issue[] => {
  const r = schema.safeParse(value)
  return r.success ? [] : (r.error.issues as Issue[])
}
const unrecognized = (schema: z.ZodType, value: unknown) =>
  issuesOf(schema, value)
    .filter((i) => i.code === 'unrecognized_keys')
    .map((i) => [i.path.join('.'), ...(i.keys ?? [])].join(':'))

describe('strictDeep', () => {
  const inner = z
    .object({ start: z.string().default('08'), end: z.string().default('18') })
    .refine((v) => v.end > v.start, 'fin después del inicio')
  const base = z.object({
    hours: inner.default({ start: '08', end: '18' }),
    social: z.object({ ig: z.string().optional() }).nullable().optional(),
    list: z.array(z.object({ a: z.number() })).optional(),
    map: z.record(z.string(), z.object({ x: z.number() })).optional(),
    either: z.union([z.object({ k: z.literal('a') }), z.object({ k: z.literal('b') })]).optional(),
    pre: z.preprocess((v) => v, z.object({ p: z.number() }).optional()),
    loose: z.looseObject({ n: z.number() }).optional(),
    text: z
      .string()
      .trim()
      .transform((s) => s.toUpperCase())
      .optional(),
  })
  const strict = strictDeep(base)

  it('rechaza claves extra en cada nivel, con mensaje en español', () => {
    expect(unrecognized(strict, { otra: 1 })).toEqual([':otra'])
    expect(unrecognized(strict, { hours: { start: '07', zz: 1 } })).toEqual(['hours:zz'])
    expect(unrecognized(strict, { social: { ig: 'x', tw: 'y' } })).toEqual(['social:tw'])
    expect(unrecognized(strict, { list: [{ a: 1, b: 2 }] })).toEqual(['list.0:b'])
    expect(unrecognized(strict, { map: { k: { x: 1, y: 2 } } })).toEqual(['map.k:y'])
    expect(unrecognized(strict, { pre: { p: 1, q: 2 } })).toEqual(['pre:q'])
    expect(strict.safeParse({ either: { k: 'a', extra: 1 } }).success).toBe(false)
    expect(issuesOf(strict, { otra: 1 })[0]?.message).toBe('Campo no reconocido: otra')
  })

  it('conserva defaults, refine, transformaciones y los objetos abiertos', () => {
    expect(strict.parse({})).toEqual({ hours: { start: '08', end: '18' } })
    expect(issuesOf(strict, { hours: { start: '10', end: '09' } })[0]?.message).toBe(
      'fin después del inicio',
    )
    expect(strict.parse({ text: ' hola ' }).text).toBe('HOLA')
    expect(strict.parse({ loose: { n: 1, libre: true } }).loose).toEqual({ n: 1, libre: true })
    expect(strict.parse({ either: { k: 'b' } }).either).toEqual({ k: 'b' })
  })

  it('no toca el esquema original (sigue descartando)', () => {
    expect(base.parse({ otra: 1, social: { ig: 'x', tw: 'y' } })).toEqual({
      hours: { start: '08', end: '18' },
      social: { ig: 'x' },
    })
  })
})

describe('patchSchemaOf estricto', () => {
  it('una clave desconocida es error (arriba y en sub-objetos), sin perder la ausencia de defaults', () => {
    expect(unrecognized(workingHoursPatchSchema, { start: '09:00', lunch: '12:00' })).toEqual([
      ':lunch',
    ])
    expect(unrecognized(notificationSettingsPatchSchema, { sms_on_escalation: true })).toEqual([
      ':sms_on_escalation',
    ])
    expect(unrecognized(publicSettingsPatchSchema, { social: { tiktok: 'https://x.co' } })).toEqual(
      ['social:tiktok'],
    )
    expect(publicSettingsPatchSchema.parse({ city: 'Medellín' })).toEqual({ city: 'Medellín' })
  })

  it('el parche de un esquema propio también es estricto', () => {
    const patch = patchSchemaOf(z.object({ a: z.number().default(1), b: z.string() }))
    expect(patch.parse({ b: 'x' })).toEqual({ b: 'x' })
    expect(unrecognized(patch, { c: 1 })).toEqual([':c'])
  })
})

describe('PATCH /v1/tenant (tenantUpdateSchema) estricto', () => {
  it('solo claves desconocidas → "Campo no reconocido", NO "Nada que actualizar"', () => {
    const issues = issuesOf(tenantUpdateSchema, { foo: 1 })
    expect(issues.map((i) => i.code)).toEqual(['unrecognized_keys'])
    expect(issues.some((i) => i.message === NOTHING_TO_UPDATE)).toBe(false)
  })

  it('cuerpo vacío → "Nada que actualizar"', () => {
    expect(issuesOf(tenantUpdateSchema, {}).map((i) => i.message)).toEqual([NOTHING_TO_UPDATE])
  })

  it('rechaza claves extra anidadas', () => {
    expect(unrecognized(tenantUpdateSchema, { settings: { theme: 'dark' } })).toEqual([
      'settings:theme',
    ])
    expect(
      unrecognized(tenantUpdateSchema, { settings: { working_hours: { start: '09:00', x: 1 } } }),
    ).toEqual(['settings.working_hours:x'])
    expect(
      unrecognized(tenantUpdateSchema, { publicSettings: { social: { tiktok: 'https://x.co' } } }),
    ).toEqual(['publicSettings.social:tiktok'])
  })

  it('un parche válido sigue igual (sin defaults)', () => {
    expect(tenantUpdateSchema.parse({ settings: { working_hours: { start: '09:00' } } })).toEqual({
      settings: { working_hours: { start: '09:00' } },
    })
  })
})

describe('PUT /v1/integrations/:kind (integrationUpdateSchema) estricto', () => {
  it('rechaza claves extra arriba, en config, en sus sub-objetos y en secrets', () => {
    const email = integrationUpdateSchema('email')
    expect(unrecognized(email, { enabled: true, label: 'x' })).toEqual([':label'])
    const config = { host: 'smtp.example.com', from: 'Equipo <a@b.co>', tls: true }
    expect(unrecognized(email, { config })).toEqual(['config:tls'])
    expect(unrecognized(email, { secrets: { pass: 'x', token: 'y' } })).toEqual(['secrets:token'])
    const wasi = integrationUpdateSchema('wasi')
    const cities = { Medellín: { id_region: 1, id_city: 2, barrio: 'x' } }
    expect(unrecognized(wasi, { config: { id_company: '1', cities } })).toEqual([
      'config.cities.Medellín:barrio',
    ])
  })

  it('cada tipo acepta su cuerpo válido mínimo', () => {
    for (const kind of INTEGRATION_KINDS) {
      expect(integrationUpdateSchema(kind).safeParse({ enabled: false }).success, kind).toBe(true)
    }
    expect(
      integrationUpdateSchema('email').parse({
        config: { host: 'smtp.example.com', from: 'a@b.co' },
        secrets: { pass: null },
      }),
    ).toEqual({
      config: { host: 'smtp.example.com', port: 587, secure: false, from: 'a@b.co' },
      secrets: { pass: null },
    })
  })
})

describe('"Nada que actualizar" solo cuando no hay otro error', () => {
  it('hoy (esquema tolerante) un cuerpo vacío sigue diciendo "Nada que actualizar"', () => {
    expect(issuesOf(leadUpdateSchema, {}).map((i) => i.message)).toEqual([NOTHING_TO_UPDATE])
  })

  it('con el esquema en estricto (P2a) las claves desconocidas son el único error', () => {
    const issues = issuesOf(strictDeep(leadUpdateSchema), { foo: 1 })
    expect(issues.map((i) => i.code)).toEqual(['unrecognized_keys'])
  })

  it('el helper compartido', () => {
    const s = z
      .strictObject({ a: z.number().optional() })
      .refine(hasSomeKey, NOTHING_TO_UPDATE_CHECK)
    expect(issuesOf(s, {}).map((i) => i.message)).toEqual([NOTHING_TO_UPDATE])
    expect(issuesOf(s, { b: 1 }).map((i) => i.code)).toEqual(['unrecognized_keys'])
    expect(s.parse({ a: 1 })).toEqual({ a: 1 })
  })
})
