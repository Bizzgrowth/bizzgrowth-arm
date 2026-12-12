import { describe, expect, it } from 'vitest'
import {
  apiKeyScopesAllow,
  matchPublicApiOperation,
  PUBLIC_API_OPERATIONS,
  type PublicApiOperation,
  publicApiBodySchema,
  publicApiCurl,
  publicApiFetch,
  publicApiSamplePath,
} from '../src/public-api'

const opById = (id: string) => PUBLIC_API_OPERATIONS.find((o) => o.id === id) as PublicApiOperation
const BASE = 'https://arm.example.com/api'

describe('registro de la API pública', () => {
  it('ids únicos, rutas /v1 y scope coherente con el método', () => {
    const ids = PUBLIC_API_OPERATIONS.map((o) => o.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const op of PUBLIC_API_OPERATIONS) {
      expect(op.path.startsWith('/v1/')).toBe(true)
      expect(op.scope).toBe(op.method === 'GET' ? 'read' : 'write')
      if (op.method === 'GET') expect(op.body).toBeUndefined()
    }
  })

  it('cada escritura con cuerpo trae un ejemplo válido para su esquema ESTRICTO', () => {
    for (const op of PUBLIC_API_OPERATIONS) {
      if (!op.body) {
        expect(op.example, op.id).toBeUndefined()
        continue
      }
      const r = publicApiBodySchema(op)?.safeParse(op.example)
      expect(r?.success, `${op.id}: ${JSON.stringify(r?.error?.issues)}`).toBe(true)
      // Un campo de más se rechaza ("Campo no reconocido"), nunca se descarta en silencio.
      const extra = publicApiBodySchema(op)?.safeParse({ ...op.example, otro: 1 })
      expect(
        extra?.error?.issues.some((i) => i.code === 'unrecognized_keys'),
        op.id,
      ).toBe(true)
    }
  })

  it('ejemplos curl y JavaScript listos para copiar', () => {
    const whoami = publicApiCurl(opById('whoami'), BASE).split('\n')
    expect(whoami[0]).toBe(`curl "${BASE}/v1/whoami" \\`)
    expect(whoami[1]).toBe('  -H "Authorization: Bearer $INMO_API_KEY"')
    expect(publicApiSamplePath(opById('listLeads'))).toBe(
      '/v1/leads?status=new,qualified&page=1&pageSize=20',
    )
    expect(publicApiSamplePath(opById('listProperties'))).toContain('city=Medell%C3%ADn')
    const post = publicApiCurl(opById('createLead'), BASE)
    expect(post).toContain(`curl -X POST "${BASE}/v1/leads"`)
    expect(post).toContain('"dataAuthorization":true')
    // Con una clave real (diálogo «Pruébala ahora»).
    expect(publicApiCurl(opById('whoami'), BASE, 'imb_x')).toContain('Bearer imb_x')
    // Apóstrofo del ejemplo escapado para el shell: ' → '\''
    const quoted = publicApiCurl({ ...opById('createLead'), example: { notes: 'd’Art' } }, BASE)
    expect(quoted).toContain('d’Art')
    const apos = publicApiCurl({ ...opById('createLead'), example: { notes: "O'Neil" } }, BASE)
    expect(apos).toContain(`O'\\''Neil`)
    const js = publicApiFetch(opById('createLead'), BASE)
    expect(js).toContain(`const res = await fetch('${BASE}/v1/leads', {`)
    expect(js).toContain("method: 'POST',")
    // Cuerpo indentado (legible), dentro del objeto de opciones.
    expect(js).toContain('  body: JSON.stringify({\n    "name": "Carlos Pérez",')
    expect(publicApiFetch(opById('whoami'), BASE)).not.toContain('method:')
  })

  it('resuelve rutas reales con parámetros y no deja pasar otras', () => {
    const id = '0b6f7c1e-2b3c-4d5e-8f90-123456789abc'
    expect(matchPublicApiOperation('GET', `/v1/leads/${id}`)?.id).toBe('getLead')
    expect(matchPublicApiOperation('HEAD', '/v1/properties')?.id).toBe('listProperties')
    expect(matchPublicApiOperation('PATCH', `/v1/leads/${id}/status`)?.id).toBe('moveLeadStatus')
    expect(matchPublicApiOperation('DELETE', `/v1/properties/${id}`)).toBeNull()
    expect(matchPublicApiOperation('GET', '/v1/api-keys')).toBeNull()
    expect(matchPublicApiOperation('GET', `/v1/leads/${id}/extra`)).toBeNull()
  })

  it('scopes: read solo lee; write y * leen y escriben', () => {
    expect(apiKeyScopesAllow(['read'], 'read')).toBe(true)
    expect(apiKeyScopesAllow(['read'], 'write')).toBe(false)
    expect(apiKeyScopesAllow(['write'], 'read')).toBe(true)
    expect(apiKeyScopesAllow(['*'], 'write')).toBe(true)
    expect(apiKeyScopesAllow([], 'read')).toBe(false)
  })
})
