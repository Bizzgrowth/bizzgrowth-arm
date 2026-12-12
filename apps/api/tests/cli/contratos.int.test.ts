import pino from 'pino'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { informe, verificarContratos } from '../../src/cli/contratos/verificar'
import type { StorageService } from '../../src/integrations/storage'
import { type Clients, connect, seed } from '../support/db/helpers'

/*
 * comprobación de contrato con datos reales: con la semilla normal da OK y con un dato
 * fuera de contrato lo reporta
 * por inmobiliaria, servicio y ruta, sin datos personales y sin escribir nada.
 */

let c: Clients
const log = pino({ level: 'silent' })
// Las lecturas solo piden `urlFor` (fotos de propiedades).
const storage = {
  urlFor: (k: string) => `/media/${k}`,
  keyFromUrl: () => null,
} as unknown as StorageService
const ANDINA = () => seed.tenant('andina')
const CARIBE = () => seed.tenant('caribe')

beforeAll(() => {
  c = connect()
})
afterAll(() => c.close())

const correr = (tenantIds: string[]) =>
  verificarContratos({ adminDb: c.adminDb.db, appDb: c.appDb.db, storage, log, tenantIds })

describe('verificarContratos ', () => {
  it('con la semilla normal: OK en todas las lecturas de las dos inmobiliarias', async () => {
    const r = await correr([ANDINA(), CARIBE()])
    expect(r.fallos).toEqual([])
    expect(r.inmobiliarias).toBe(2)
    // 14 lecturas por inmobiliaria (los detalles solo si hay filas; la semilla las tiene).
    expect(r.consultas).toBeGreaterThanOrEqual(2 * 10)
    expect(informe(r)).toBe(`contratos OK (2 inmobiliarias, ${r.consultas} consultas)`)
  })

  it('un dato fuera de contrato se reporta con inmobiliaria, servicio y ruta, sin datos', async () => {
    // Los mapeadores descartan lo inválido de casi todo (p. ej. preferencias del lead); los
    // hallazgos de moderación de una propiedad (jsonb) salen tal cual: ahí sí se sale del esquema.
    const antes = await c.admin<{ id: string; flags: unknown }[]>`
      select id, moderation_flags as flags from public.properties where tenant_id = ${ANDINA()}`
    expect(antes.length).toBeGreaterThan(0)
    const secreto = 'texto-personal-del-cliente'
    try {
      await c.admin`
        update public.properties set moderation_flags = ${c.admin.json([{ detalle: secreto }])}
        where tenant_id = ${ANDINA()}`
      const r = await correr([ANDINA(), CARIBE()])
      expect(r.fallos.length).toBeGreaterThan(0)
      expect(r.fallos.every((f) => f.tenantId === ANDINA())).toBe(true)
      const lista = r.fallos.find((f) => f.servicio === 'properties/list')
      expect(lista?.errores.some((e) => e.ruta.includes('moderation.flags'))).toBe(true)
      const texto = informe(r)
      expect(texto).toContain('contratos FALLAN')
      expect(texto).toContain(ANDINA())
      expect(texto).toContain('properties/list')
      expect(texto).not.toContain(CARIBE())
      // El valor que no cumple no sale en el informe.
      expect(texto).not.toContain(secreto)
    } finally {
      for (const p of antes) {
        await c.admin`update public.properties set moderation_flags = ${c.admin.json(p.flags as never)} where id = ${p.id}`
      }
    }
  })

  it('es de solo lectura: no escribe nada (transacción READ ONLY)', async () => {
    const antes = await c.admin<{ n: string }[]>`select count(*)::text as n from public.leads`
    await correr([ANDINA()])
    const despues = await c.admin<{ n: string }[]>`select count(*)::text as n from public.leads`
    expect(despues[0]?.n).toBe(antes[0]?.n)
  })
})
