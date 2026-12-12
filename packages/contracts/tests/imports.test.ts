import { describe, expect, it } from 'vitest'
import {
  autoMapColumns,
  IMPORT_ENTITIES,
  IMPORT_FIELDS,
  normalizeHeader,
} from '../src/import-fields'
import { importConfirmInputSchema, importMappingSchema } from '../src/imports'
import { decideAccess, roleHasPermission } from '../src/permissions'
import { routePermission } from '../src/route-policies'

describe('importación masiva: campos y mapeo automático', () => {
  it('normaliza encabezados (tildes, mayúsculas, signos, m²)', () => {
    expect(normalizeHeader('  Área total (m²) ')).toBe('area total m2')
    expect(normalizeHeader('CELULAR/WhatsApp')).toBe('celular whatsapp')
  })

  it('reconoce sinónimos ("Valor", "Canon", "Barrio") y cada columna se usa una vez', () => {
    const m = autoMapColumns('properties', ['VALOR', 'Canon mensual', 'Barrio', 'Título', 'Valor'])
    expect(m.price).toBe(0)
    expect(m.rentPrice).toBe(1)
    expect(m.zone).toBe(2)
    expect(m.title).toBe(3)
    // La segunda columna "Valor" no se asigna a nada (cada columna, un campo).
    expect(Object.values(m).filter((v) => v === 4)).toHaveLength(0)
  })

  it('también encabezados que EMPIEZAN por la etiqueta ("Precio (COP)")', () => {
    expect(autoMapColumns('properties', ['Precio (COP)']).price).toBe(0)
  })

  it('claves únicas y ningún nombre de encabezado pertenece a dos campos (sin ambigüedad)', () => {
    for (const entity of IMPORT_ENTITIES) {
      const keys = IMPORT_FIELDS[entity].map((f) => f.key)
      expect(new Set(keys).size).toBe(keys.length)
      const owner = new Map<string, string>()
      const clashes: string[] = []
      for (const f of IMPORT_FIELDS[entity]) {
        for (const name of [f.label, ...f.synonyms].map(normalizeHeader)) {
          const prev = owner.get(name)
          if (prev && prev !== f.key) clashes.push(`${name}: ${prev} / ${f.key}`)
          owner.set(name, f.key)
        }
      }
      expect(clashes, entity).toEqual([])
    }
  })

  it('mapeo: solo índices de columna válidos', () => {
    expect(importMappingSchema.safeParse({ title: 0, price: null }).success).toBe(true)
    expect(importMappingSchema.safeParse({ title: -1 }).success).toBe(false)
    expect(importMappingSchema.safeParse({ title: 100 }).success).toBe(false)
  })

  it('la declaración de leads solo acepta `true`; duplicados por defecto = omitir', () => {
    expect(importConfirmInputSchema.parse({ mapping: {} }).duplicateMode).toBe('skip')
    expect(
      importConfirmInputSchema.safeParse({ mapping: {}, dataAuthorization: false }).success,
    ).toBe(false)
  })
})

describe('permiso `imports:manage`', () => {
  it('lo tienen exactamente los roles que hoy crean propiedades, propietarios y leads', () => {
    for (const role of ['admin', 'agent', 'read_only'] as const) {
      const canCreate =
        roleHasPermission(role, 'properties:write') &&
        roleHasPermission(role, 'owners:write') &&
        roleHasPermission(role, 'leads:write')
      expect(roleHasPermission(role, 'imports:manage'), role).toBe(canCreate)
    }
    expect(decideAccess('read_only', 'imports:manage')).toBe('hidden')
    expect(routePermission('POST', '/v1/imports/:id/confirm')).toBe('imports:manage')
  })
})
