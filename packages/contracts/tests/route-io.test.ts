import { describe, expect, expectTypeOf, it } from 'vitest'
import { z } from 'zod'
import {
  API_ROUTE_POLICIES,
  confirmDeleteSchema,
  externalRouteGroup,
  INTEGRATION_KINDS,
  ROUTE_IO,
  ROUTE_IO_PENDING,
  type RouteBody,
  type RouteData,
  type RouteIo,
  type RouteQuery,
  routeIo,
  routesWithoutIo,
} from '../src'

/*
 * el registro ROUTE_IO (ruta ⇄ cuerpo ⇄ consulta ⇄ respuesta) está completo y bien formado.
 * La conformidad contra la API real la prueba `apps/api/tests/security/contracts-conformance`
 * (toda ruta GET registrada en la app debe estar aquí y responder lo que dice su esquema).
 */

const entries = Object.entries(ROUTE_IO as Readonly<Record<string, RouteIo>>)
const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']

describe('registro ROUTE_IO', () => {
  it('cada clave es `<MÉTODO> <patrón>` de una ruta con permiso o de un grupo externo público', () => {
    const unknown = entries
      .map(([k]) => k)
      .filter((k) => {
        const [method = '', path = ''] = k.split(' ')
        if (!METHODS.includes(method) || !path.startsWith('/')) return true
        if (API_ROUTE_POLICIES[k]) return false
        return externalRouteGroup(path)?.access !== 'public'
      })
    expect(unknown).toEqual([])
  })

  it('toda ruta de /v1 con permiso está declarada (o en la lista exacta de pendientes)', () => {
    expect(routesWithoutIo()).toEqual([])
  })

  it('los pendientes existen, no están declarados y no se repiten', () => {
    const declared = new Set(entries.map(([k]) => k))
    for (const k of ROUTE_IO_PENDING) {
      expect(API_ROUTE_POLICIES[k], k).toBeDefined()
      expect(declared.has(k), k).toBe(false)
    }
    expect(new Set(ROUTE_IO_PENDING).size).toBe(ROUTE_IO_PENDING.length)
  })

  it('cada entrada declara algo y con esquemas de Zod', () => {
    for (const [k, io] of entries) {
      expect(io.body || io.bodyByKind || io.multipart || io.query || io.response, k).toBeTruthy()
      if (io.body) expect(io.body, k).toBeInstanceOf(z.ZodType)
      if (io.query) expect(io.query, k).toBeInstanceOf(z.ZodType)
      if (io.response?.kind === 'json') expect(io.response.schema, k).toBeInstanceOf(z.ZodType)
      if (io.response && io.response.kind !== 'json') expect(io.response.reason, k).not.toBe('')
    }
  })

  it('GET/HEAD no declaran cuerpo; DELETE solo la confirmación { confirm: true }; toda GET declara su respuesta', () => {
    for (const [k, io] of entries) {
      const method = k.split(' ')[0]
      if (method === 'GET' || method === 'HEAD') {
        expect(io.body ?? io.bodyByKind ?? io.multipart, k).toBeUndefined()
      }
      if (method === 'DELETE') {
        // borrar una bandeja o una vía exige la confirmación explícita en el cuerpo.
        expect(io.bodyByKind ?? io.multipart, k).toBeUndefined()
        if (io.body) expect(io.body, k).toBe(confirmDeleteSchema)
      }
      if (method === 'GET') expect(io.response, k).toBeDefined()
    }
  })

  it('las listas paginadas responden totales y aceptan page/pageSize', () => {
    const paginated = entries.filter(
      ([, io]) => io.response?.kind === 'json' && io.response.paginated,
    )
    expect(paginated.length).toBeGreaterThanOrEqual(16)
    for (const [k, io] of paginated) {
      const schema = io.response?.kind === 'json' ? (io.response.schema as z.ZodObject) : null
      expect(Object.keys(schema?.shape ?? {}), k).toEqual(
        expect.arrayContaining(['items', 'total', 'page', 'pageSize', 'totalPages']),
      )
      if (io.query) {
        expect(io.query.safeParse({ page: '2', pageSize: '1' }).success, k).toBe(true)
      }
    }
  })

  it('integraciones: un cuerpo ESTRICTO por cada tipo', () => {
    const io = routeIo('PUT', '/v1/integrations/:kind')
    expect(Object.keys(io?.bodyByKind ?? {}).sort()).toEqual([...INTEGRATION_KINDS].sort())
    const email = io?.bodyByKind?.email
    expect(email?.safeParse({ enabled: true, extra: 1 }).success).toBe(false)
  })

  it('crear cita devuelve `deduplicated`; el monitor pagina con `hasMore`', () => {
    const cita = routeIo('POST', '/v1/appointments')?.response
    expect(cita?.kind === 'json' && cita.status).toBe(201)
    const citaShape = cita?.kind === 'json' ? (cita.schema as z.ZodObject).shape : {}
    expect(citaShape).toHaveProperty('deduplicated')
    const logs = routeIo('GET', '/v1/monitor/process-logs')?.response
    const logsShape = logs?.kind === 'json' ? (logs.schema as z.ZodObject).shape : {}
    expect(Object.keys(logsShape).sort()).toEqual(['hasMore', 'items'])
  })

  it('bandejas de WhatsApp: las 11 mutaciones declaradas y fuera de los pendientes', () => {
    const MUTATIONS = [
      'POST /v1/whatsapp/numbers',
      'PATCH /v1/whatsapp/numbers/:id',
      'DELETE /v1/whatsapp/numbers/:id',
      'POST /v1/whatsapp/numbers/:id/connect',
      'POST /v1/whatsapp/numbers/:id/active-route',
      'POST /v1/whatsapp/numbers/:id/routes/:routeId/unlink',
      'DELETE /v1/whatsapp/numbers/:id/routes/:routeId',
      'POST /v1/whatsapp/numbers/:id/routes/:routeId/templates/sync',
      'POST /v1/whatsapp/meta/discover',
      'POST /v1/whatsapp/meta/connect',
      'POST /v1/whatsapp/meta/embedded-signup',
    ]
    const declared = ROUTE_IO as Readonly<Record<string, RouteIo>>
    for (const k of MUTATIONS) {
      expect(declared[k]?.response, k).toBeDefined()
      expect(ROUTE_IO_PENDING, k).not.toContain(k)
    }
    expect(ROUTE_IO_PENDING.filter((k) => k.includes('/whatsapp/numbers'))).toEqual([])
    // Crear por QR responde 201; borrar sin confirmación no pasa el esquema.
    const crear = routeIo('POST', '/v1/whatsapp/numbers')?.response
    expect(crear?.kind === 'json' && crear.status).toBe(201)
    const borrar = routeIo('DELETE', '/v1/whatsapp/numbers/:id')?.body
    expect(borrar?.safeParse({}).success).toBe(false)
    expect(borrar?.safeParse({ confirm: true }).success).toBe(true)
    // Elegir vía: el id de la vía es obligatorio (uuid).
    const elegir = routeIo('POST', '/v1/whatsapp/numbers/:id/active-route')?.body
    expect(elegir?.safeParse({ routeId: 'x' }).success).toBe(false)
    expectTypeOf<RouteData<'DELETE /v1/whatsapp/numbers/:id'>['outcome']>().toEqualTypeOf<
      'deleted' | 'archived'
    >()
    expectTypeOf<RouteBody<'POST /v1/whatsapp/meta/connect'>>().toHaveProperty('makeActive')
  })

  it('routeIo busca por método (sin importar mayúsculas) y patrón', () => {
    expect(routeIo('get', '/v1/leads')).toBe(ROUTE_IO['GET /v1/leads'])
    expect(routeIo('GET', '/v1/no-existe')).toBeUndefined()
  })

  it('los tipos salen del registro (cliente tipado)', () => {
    expectTypeOf<RouteData<'POST /v1/appointments'>>().toHaveProperty('deduplicated')
    expectTypeOf<RouteData<'GET /v1/monitor/process-logs'>['hasMore']>().toEqualTypeOf<boolean>()
    expectTypeOf<RouteBody<'POST /v1/leads'>>().toHaveProperty('phone')
    expectTypeOf<RouteQuery<'GET /v1/leads'>>().toHaveProperty('page')
    expectTypeOf<RouteBody<'GET /v1/leads'>>().toBeNever()
  })
})
