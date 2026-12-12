import type { DataImport } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import writeXlsxFile from 'write-excel-file/node'
import { dataImports } from '../../../src/db/schema'
import { buildTestApp, type TestApp } from '../../../src/integrations/testing'
import { GENERIC_NOT_FOUND } from '../../../src/middleware/error-handler'
import { runImport } from '../../../src/modules/imports/job'
import { purgeImportData } from '../../../src/modules/imports/maintenance'
import type { IntApp } from '../../support/int-app'
import { type Client, cleanupTestData, ORIGIN, registerTenant } from '../../support/int-app'
import { addMember } from '../users/team.test-helper'
import { confirm, csvFile, pump, upload, uploadOk } from './imports.test-helper'

/*
 * seguridad de la importación: aislamiento entre inmobiliarias, permisos con paridad
 * (solo lectura no la ve: 404; API keys: 404), límites (10 MB, 20.000 filas), tipo por
 * contenido, una importación en curso por inmobiliaria, cancelación, IP de la declaración y
 * limpieza del archivo original.
 */

let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let agent: Client
let reader: Client
let readerId: string

const owners = (n = 1) =>
  csvFile([
    ['Nombre', 'Celular'],
    ...Array.from({ length: n }, (_, i) => [
      `Dueño ${i}`,
      `310${String(1_000_000 + i).padStart(7, '0')}`,
    ]),
  ])

beforeAll(async () => {
  t = await buildTestApp({ env: { TRUST_PROXY: 'true' } })
  A = await registerTenant(t.app)
  B = await registerTenant(t.app)
  agent = (await addMember(t as unknown as IntApp, A.client, 'agent')).client
  const r = await addMember(t as unknown as IntApp, A.client, 'read_only')
  reader = r.client
  readerId = r.id
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('permisos (paridad con la matriz)', () => {
  it('asesor puede importar; solo lectura no ve la función (404 genérico)', async () => {
    expect((await upload(agent, 'owners', owners())).status).toBe(201)
    for (const [method, path] of [
      ['GET', '/v1/imports'],
      ['GET', '/v1/imports/templates/leads'],
      ['POST', '/v1/imports'],
    ] as const) {
      const res = await reader.call(method, path)
      expect(res.status, path).toBe(404)
      expect(res.body).toEqual(GENERIC_NOT_FOUND)
    }
  })

  it('API key (aunque sea write): 404, la importación no es parte de la API pública', async () => {
    const key = await A.client.post<{ key: string }>('/v1/api-keys', {
      name: 'k',
      scopes: ['write'],
    })
    expect(key.status).toBe(201)
    const res = await t.app.request('/v1/imports', {
      headers: { Authorization: `Bearer ${key.body.data.key}` },
    })
    expect(res.status).toBe(404)
  })

  it('el trabajo usa el rol ACTUAL de quien confirmó: si ya no puede importar, no escribe', async () => {
    const member = await addMember(t as unknown as IntApp, A.client, 'agent')
    const imp = await uploadOk(member.client, 'owners', owners(2))
    expect((await confirm(member.client, imp)).status).toBe(202)
    await A.client.patch(`/v1/users/${member.id}`, { role: 'read_only' })
    expect(await runImport(t.deps, { tenantId: A.tenantId, importId: imp.id })).toBe('failed')
    const done = (await A.client.get<DataImport>(`/v1/imports/${imp.id}`)).body.data
    expect(done.status).toBe('failed')
    expect(done.result.created).toBe(0)
  })
})

describe('aislamiento entre inmobiliarias', () => {
  it('otra inmobiliaria no ve, no previsualiza, no confirma ni descarga (mismo 404)', async () => {
    const imp = await uploadOk(A.client, 'owners', owners())
    const other = B.client
    for (const [method, path] of [
      ['GET', `/v1/imports/${imp.id}`],
      ['POST', `/v1/imports/${imp.id}/preview`],
      ['POST', `/v1/imports/${imp.id}/confirm`],
      ['POST', `/v1/imports/${imp.id}/cancel`],
      ['GET', `/v1/imports/${imp.id}/rejections`],
    ] as const) {
      const res = await other.call(method, path, method === 'POST' ? { json: { mapping: {} } } : {})
      expect(res.status, path).toBe(404)
      expect(res.body).toEqual(GENERIC_NOT_FOUND)
    }
    const list = await other.get<{ items: DataImport[] }>('/v1/imports')
    expect(list.body.data.items.some((i) => i.id === imp.id)).toBe(false)
    // Un trabajo con el tenant equivocado no toca nada.
    expect(await runImport(t.deps, { tenantId: B.tenantId, importId: imp.id })).toBe('skipped')
    await A.client.post(`/v1/imports/${imp.id}/cancel`)
  })
})

describe('límites y tipo de archivo', () => {
  it('más de 10 MB → 413', async () => {
    const big = new File([new Uint8Array(10 * 1024 * 1024 + 10).fill(65)], 'grande.csv')
    const res = await upload(A.client, 'owners', big)
    expect(res.status).toBe(413)
  })

  it('más de 20.000 filas → 400 con mensaje claro', async () => {
    const rows = `Nombre;Celular\n${'Ana;3001112233\n'.repeat(20_001)}`
    const res = await upload(A.client, 'owners', new File([rows], 'muchas.csv'))
    expect(res.status).toBe(400)
    expect(res.body.error.message).toContain('20000')
  })

  it('el tipo se valida por CONTENIDO: un PDF o un .xls renombrado se rechaza (415)', async () => {
    const pdf = new File(['%PDF-1.7\n...'], 'clientes.csv', { type: 'text/csv' })
    expect((await upload(A.client, 'owners', pdf)).status).toBe(415)
    const xls = new File([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1])], 'viejo.xlsx')
    const res = await upload(A.client, 'owners', xls)
    expect(res.status).toBe(415)
    expect(res.body.error.message).toContain('.xls')
  })

  it('un .xlsx real (aunque se llame .csv) se lee como Excel', async () => {
    const file = await writeXlsxFile([
      {
        sheet: 'Datos',
        data: [
          ['Nombre', 'Celular'],
          ['Excel Uno', '3205556677'],
        ],
      },
    ]).toBuffer()
    const imp = await uploadOk(A.client, 'owners', new File([new Uint8Array(file)], 'engaño.csv'))
    expect(imp.format).toBe('xlsx')
    expect(imp.mapping).toMatchObject({ name: 0, phone: 1 })
    await A.client.post(`/v1/imports/${imp.id}/cancel`)
  })

  it('entidad desconocida → 400', async () => {
    expect((await upload(A.client, 'usuarios', owners())).status).toBe(400)
  })
})

describe('una importación en curso por inmobiliaria, cancelación y limpieza', () => {
  it('la segunda confirmación responde 409 mientras la primera está en cola', async () => {
    const first = await uploadOk(A.client, 'owners', owners(3))
    const second = await uploadOk(agent, 'owners', owners(2))
    expect((await confirm(A.client, first)).status).toBe(202)
    const res = await confirm(agent, second)
    expect(res.status).toBe(409)
    expect(res.body.error.message).toContain('Ya hay una importación en curso')
    // Otra inmobiliaria no se ve afectada.
    const otherImp = await uploadOk(B.client, 'owners', owners(1))
    expect((await confirm(B.client, otherImp)).status).toBe(202)
    // Cancelar la que está en cola: el trabajo ya no la procesa y el archivo se borra.
    const cancelled = await A.client.post<DataImport>(`/v1/imports/${first.id}/cancel`)
    expect(cancelled.body.data.status).toBe('cancelled')
    await pump(t)
    const [cnt] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.data_import_files where import_id = ${first.id}`
    expect(cnt?.n).toBe(0)
    expect((await confirm(agent, second)).status).toBe(202)
    await pump(t)
    const done = (await agent.get<DataImport>(`/v1/imports/${second.id}`)).body.data
    expect(done.status).toBe('completed')
  })

  it('la IP de quien declara queda en la importación (evidencia de los leads)', async () => {
    const imp = await uploadOk(A.client, 'leads', csvFile([['Celular'], ['3117778899']]))
    const res = await A.client.call<DataImport>('POST', `/v1/imports/${imp.id}/confirm`, {
      json: { mapping: imp.mapping, dataAuthorization: true },
      headers: { 'X-Forwarded-For': '203.0.113.9', Origin: ORIGIN },
    })
    expect(res.status).toBe(202)
    await pump(t)
    const [ev] = await t.admin<{ ip: string }[]>`
      select host(c.ip) as ip from public.consent_records c
      join public.leads l on l.id = c.subject_id where l.phone = '+573117778899'`
    expect(ev?.ip).toBe('203.0.113.9')
  })

  it('el mantenimiento cancela borradores de más de 24 h y borra su archivo', async () => {
    const imp = await uploadOk(A.client, 'owners', owners())
    await t.su`update public.data_imports set created_at = now() - interval '25 hours' where id = ${imp.id}`
    const res = await purgeImportData(t.deps)
    expect(res.drafts).toBeGreaterThanOrEqual(1)
    const done = (await A.client.get<DataImport>(`/v1/imports/${imp.id}`)).body.data
    expect(done.status).toBe('cancelled')
    const [cnt] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.data_import_files where import_id = ${imp.id}`
    expect(cnt?.n).toBe(0)
  })

  it('RLS: solo lectura no lee ni escribe importaciones aunque llegue a la base', async () => {
    const asReader = { tenantId: A.tenantId, userId: readerId, role: 'read_only' as const }
    const seen = await t.deps.data.withTenant(asReader, (tx) => tx.select().from(dataImports))
    expect(seen).toHaveLength(0)
    await expect(
      t.deps.data.withTenant(asReader, (tx) =>
        tx.insert(dataImports).values({
          tenantId: A.tenantId,
          entity: 'owners',
          fileName: 'x.csv',
          format: 'csv',
          fileSize: 1,
          totalRows: 1,
        }),
      ),
    ).rejects.toThrow()
    // Y un asesor de OTRA inmobiliaria no ve las de A.
    const asOther = { tenantId: B.tenantId, userId: B.userId, role: 'admin' as const }
    const other = await t.deps.data.withTenant(asOther, (tx) => tx.select().from(dataImports))
    expect(other.every((r) => r.tenantId === B.tenantId)).toBe(true)
  })
})
