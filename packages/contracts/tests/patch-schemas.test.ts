import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import * as contracts from '../src'
import {
  INTEGRATION_KINDS,
  integrationUpdateSchema,
  notificationSettingsPatchSchema,
  patchSchemaOf,
  tenantUpdateSchema,
  workingHoursPatchSchema,
} from '../src'

/*
 * en Zod 4 `.partial()` conserva los `.default()`. Un cuerpo de PATCH no puede inventar
 * valores para las claves que el cliente no envió (pisaría lo guardado). Esta guarda recorre
 * TODOS los esquemas de actualización exportados (y sus sub-objetos) y falla si alguno rellena
 * una clave ausente.
 */

type Def = { type?: string; innerType?: unknown; in?: unknown; out?: unknown; shape?: unknown }
const defOf = (s: unknown): Def => (s as { _zod?: { def?: Def } })?._zod?.def ?? {}

/** Quita envoltorios (optional/nullable/default/pipe…) hasta llegar al esquema de base. */
function unwrap(schema: unknown): unknown {
  let cur = schema
  for (let i = 0; i < 10; i++) {
    const def = defOf(cur)
    if (['optional', 'nullable', 'default', 'prefault', 'readonly'].includes(def.type ?? '')) {
      cur = def.innerType
    } else if (def.type === 'pipe') {
      cur = defOf(def.in).type === 'transform' ? def.out : def.in
    } else break
  }
  return cur
}

/** Rutas de las claves que el esquema rellena aunque no lleguen en el cuerpo. */
function leakedDefaults(schema: unknown, path = ''): string[] {
  const obj = unwrap(schema)
  if (!(obj instanceof z.ZodObject)) return []
  return Object.entries(obj.shape).flatMap(([key, field]) => {
    const here = `${path}.${key}`
    const r = z.safeParse(field, undefined)
    const own = r.success && r.data !== undefined ? [here] : []
    return [...own, ...leakedDefaults(field, here)]
  })
}

const updateSchemas = Object.entries(contracts).filter(
  ([name, s]) => /(Update|Patch)Schema$/.test(name) && s instanceof z.ZodType,
)

describe('esquemas de parche: sin defaults que pisen datos', () => {
  it('hay esquemas de actualización que revisar', () => {
    expect(updateSchemas.map(([n]) => n)).toEqual(
      expect.arrayContaining([
        'tenantUpdateSchema',
        'propertyUpdateSchema',
        'leadUpdateSchema',
        'ownerUpdateSchema',
        'notificationSettingsPatchSchema',
        'publicSettingsPatchSchema',
      ]),
    )
  })

  it('la guarda detecta el fallo original (`.partial()` con defaults)', () => {
    const viejo = z.object({ n: contracts.notificationSettingsSchema.partial() })
    expect(leakedDefaults(viejo)).toEqual([
      '.n.email_on_escalation',
      '.n.email_on_appointment',
      '.n.notify_phone',
      '.n.staff_texts',
    ])
  })

  it.each(updateSchemas)('%s no rellena claves ausentes', (_name, schema) => {
    expect(leakedDefaults(schema)).toEqual([])
  })

  it('PUT de integraciones: `enabled`/`secrets` sin defaults (`config` se reemplaza completo)', () => {
    for (const kind of INTEGRATION_KINDS) {
      expect(leakedDefaults(integrationUpdateSchema(kind).omit({ config: true }))).toEqual([])
    }
  })

  it('un aviso solo trae ese aviso (no pisa notify_phone)', () => {
    expect(
      tenantUpdateSchema.parse({ settings: { notifications: { email_on_escalation: false } } }),
    ).toEqual({ settings: { notifications: { email_on_escalation: false } } })
    expect(tenantUpdateSchema.parse({ settings: { working_hours: { start: '09:00' } } })).toEqual({
      settings: { working_hours: { start: '09:00' } },
    })
  })

  it('el parche conserva las validaciones de cada campo', () => {
    expect(notificationSettingsPatchSchema.safeParse({ notify_phone: '3001234567' }).success).toBe(
      false,
    )
    expect(notificationSettingsPatchSchema.parse({ notify_phone: '+573001234567' })).toEqual({
      notify_phone: '+573001234567',
    })
    expect(notificationSettingsPatchSchema.parse({ notify_phone: null })).toEqual({
      notify_phone: null,
    })
    expect(workingHoursPatchSchema.safeParse({ start: '25:00' }).success).toBe(false)
  })

  it('patchSchemaOf rechaza un campo que valida después de su default', () => {
    const mal = z.object({
      a: z
        .string()
        .default('x')
        .refine((v) => v.length > 0),
    })
    expect(() => patchSchemaOf(mal)).toThrow(/valida después de \.default/)
    const bien = z.object({
      a: z
        .string()
        .refine((v) => v.length > 0)
        .default('x'),
      b: z.number(),
    })
    expect(patchSchemaOf(bien).parse({ b: 1 })).toEqual({ b: 1 })
    expect(patchSchemaOf(bien).safeParse({ a: '' }).success).toBe(false)
  })
})
