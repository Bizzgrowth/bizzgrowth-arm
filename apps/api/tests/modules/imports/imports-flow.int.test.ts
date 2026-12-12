import type { DataImport } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { JOB_NAMES } from '../../../src/integrations/runtime'
import { buildTestApp, type TestApp } from '../../../src/integrations/testing'
import { type Client, cleanupTestData, registerTenant } from '../../support/int-app'
import { confirm, csvFile, importAll, preview, pump, uploadOk } from './imports.test-helper'

/*
 * importación masiva de punta a punta: subir → mapeo automático → vista previa con
 * errores fila por fila → confirmar → trabajo por lotes → resultado, duplicados (omitir y
 * actualizar), moderación, CSV de rechazados y borrado del archivo original.
 */

let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let admin: Client

const HEADERS = [
  'Título',
  'Tipo',
  'Operación',
  'Precio',
  'Ciudad',
  'Departamento',
  'Dirección',
  'Celular propietario',
]

beforeAll(async () => {
  t = await buildTestApp()
  A = await registerTenant(t.app)
  admin = A.client
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('propietarios', () => {
  it('importa, omite duplicados y luego los actualiza si se pide', async () => {
    const file = () =>
      csvFile([
        ['Nombre', 'Celular', 'Correo', 'Aprueba cada visita'],
        ['María Ríos', '300 111 2233', 'maria@x.co', 'Sí'],
        ['Pedro Gil', '3002223344', '', 'No'],
        ['Sin teléfono', '', '', ''],
      ])
    const first = await importAll(t, admin, 'owners', file())
    expect(first.status).toBe('completed')
    expect(first.result).toEqual({ created: 2, updated: 0, skipped: 0, rejected: 1 })
    const again = await importAll(t, admin, 'owners', file())
    expect(again.result).toEqual({ created: 0, updated: 0, skipped: 2, rejected: 1 })
    const upd = await importAll(
      t,
      admin,
      'owners',
      csvFile([
        ['Nombre', 'Celular'],
        ['María Fernanda Ríos', '+573001112233'],
      ]),
      { duplicateMode: 'update' },
    )
    expect(upd.result).toEqual({ created: 0, updated: 1, skipped: 0, rejected: 0 })
    const [owner] = await t.admin<
      { name: string; email: string; requires_visit_approval: boolean }[]
    >`
      select name, email, requires_visit_approval from public.owners
      where tenant_id = ${A.tenantId} and phone = '+573001112233'`
    // Solo cambia lo que trae la fila: el correo y la aprobación se conservan.
    expect(owner).toEqual({
      name: 'María Fernanda Ríos',
      email: 'maria@x.co',
      requires_visit_approval: true,
    })
  })
})

describe('propiedades', () => {
  let imp: DataImport

  it('subir: detecta columnas solas y guarda una muestra', async () => {
    imp = await uploadOk(
      admin,
      'properties',
      csvFile([
        HEADERS,
        [
          'Apartamento en Laureles',
          'Apartamento',
          'Venta',
          '$ 450.000.000',
          'Medellín',
          'Antioquia',
          'Cra 70 # 1-2',
          '3001112233',
        ],
        ['Casa campestre', 'Casa', 'Arriendo', '', 'Rionegro', 'Antioquia', 'Vereda X', ''],
        ['Lote', 'Castillo', 'Venta', 'abc', 'Cali', '', '', ''],
        [
          'Oficina sin dueño',
          'Oficina',
          'Venta',
          '300000000',
          'Bogotá',
          'Cundinamarca',
          'Cl 100',
          '3209999999',
        ],
        [
          'Apartamento en Laureles',
          'Apartamento',
          'Venta',
          '460000000',
          'Medellín',
          'Antioquia',
          'Cra 70 # 1-2',
          '',
        ],
        [
          'Casa para pornografía y prostitución',
          'Casa',
          'Venta',
          '100000000',
          'Cali',
          'Valle',
          'Cl 1',
          '',
        ],
      ]),
    )
    expect(imp.status).toBe('uploaded')
    expect(imp.totalRows).toBe(6)
    expect(imp.headers).toEqual(HEADERS)
    expect(imp.mapping).toMatchObject({
      title: 0,
      propertyType: 1,
      operation: 2,
      price: 3,
      ownerPhone: 7,
    })
    expect(imp.sample).toHaveLength(5)
  })

  it('vista previa: errores fila por fila con las validaciones del alta manual', async () => {
    const res = await preview(admin, imp)
    expect(res.status).toBe(200)
    const p = res.body.data
    expect(p.totalRows).toBe(6)
    expect(p.duplicatesInFile).toBe(1)
    expect(p.missingRequired).toEqual([])
    const byRow = (row: number) =>
      p.errors
        .filter((e) => e.row === row)
        .map((e) => e.message)
        .join(' | ')
    expect(byRow(3)).toContain('Canon de arriendo: ingresa el canon')
    expect(byRow(4)).toContain('Tipo de inmueble: "Castillo" no es válido')
    expect(byRow(4)).toContain('Precio de venta: "abc" no es un número válido')
    expect(byRow(5)).toContain('no hay un propietario registrado')
    expect(byRow(6)).toContain('repite la fila 2')
    // Sin columna obligatoria asignada → se avisa.
    const sinCiudad = await admin.post<{ missingRequired: string[] }>(
      `/v1/imports/${imp.id}/preview`,
      {
        mapping: { ...imp.mapping, city: null },
      },
    )
    expect(sinCiudad.body.data.missingRequired).toEqual(['Ciudad'])
  })

  it('confirmar: trabajo en segundo plano; resultado, moderación y archivo borrado', async () => {
    const res = await confirm(admin, imp)
    expect(res.status).toBe(202)
    expect(res.body.data.status).toBe('queued')
    await pump(t)
    const done = (await admin.get<DataImport>(`/v1/imports/${imp.id}`)).body.data
    expect(done.status).toBe('completed')
    expect(done.processedRows).toBe(6)
    // 1 creada (Laureles) + la de texto obsceno NO (rechazada por la moderación).
    expect(done.result).toEqual({ created: 1, updated: 0, skipped: 0, rejected: 5 })
    expect(done.sample).toEqual([])
    const [cnt] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.data_import_files where import_id = ${imp.id}`
    expect(cnt?.n).toBe(0)
    const props = await t.admin<
      { title: string; owner_id: string | null; property_code: string; moderation_status: string }[]
    >`
      select title, owner_id, property_code, moderation_status from public.properties where tenant_id = ${A.tenantId}`
    expect(props).toHaveLength(1)
    expect(props[0]?.owner_id).not.toBeNull()
    expect(props[0]?.property_code).toMatch(/^PROP-\d+$/)
    expect(props[0]?.moderation_status).toBe('approved')
    // Auditoría: quién importó qué (ids del lote) y el cierre.
    const audit = await t.admin<
      { action: string; actor_user_id: string; diff: { created?: string[] } }[]
    >`
      select action, actor_user_id, diff from public.audit_log
      where tenant_id = ${A.tenantId} and entity_id = ${imp.id} order by chain_seq`
    expect(audit.map((a) => a.action)).toEqual([
      'import.uploaded',
      'import.confirmed',
      'import.batch_processed',
      'import.completed',
    ])
    expect(audit[2]?.actor_user_id).toBe(A.userId)
    expect(audit[2]?.diff.created).toHaveLength(1)
  })

  it('CSV de rechazados: fila, motivo y valores originales', async () => {
    const res = await t.app.request(`/v1/imports/${imp.id}/rejections`, {
      headers: { Cookie: admin.cookie },
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/csv')
    expect(res.headers.get('cache-control')).toBe('no-store')
    const text = await res.text()
    const lines = text.replace('﻿', '').trim().split('\r\n')
    expect(lines[0]).toBe(`Fila;Motivo;${HEADERS.join(';')}`)
    expect(lines).toHaveLength(6)
    expect(lines.some((l) => l.startsWith('7;') && l.includes('no se permite'))).toBe(true)
  })

  it('Lo importado se publica al instante; un precio absurdo queda como alerta', async () => {
    const done = await importAll(
      t,
      admin,
      'properties',
      csvFile([
        HEADERS,
        [
          'Casa nueva en Envigado',
          'Casa',
          'Venta',
          '450',
          'Envigado',
          'Antioquia',
          'Cl 30 # 1',
          '',
        ],
      ]),
    )
    expect(done.result.created).toBe(1)
    const [row] = await t.admin<
      { moderation_status: string; alert_status: string | null; codes: string[] }[]
    >`
      select moderation_status, alert_status,
        array(select f->>'code' from jsonb_array_elements(moderation_flags) f) as codes
      from public.properties where tenant_id = ${A.tenantId} and title = 'Casa nueva en Envigado'`
    expect(row).toMatchObject({ moderation_status: 'approved', alert_status: 'open' })
    expect(row?.codes).toContain('price_too_low')
  })

  it('duplicados por código: omitir por defecto; actualizar solo lo que trae la fila', async () => {
    const [p] = await t.admin<{ property_code: string }[]>`
      select property_code from public.properties where tenant_id = ${A.tenantId} order by created_at limit 1`
    const code = p?.property_code as string
    const rows = [
      ['Código', 'Título', 'Tipo', 'Precio', 'Ciudad', 'Departamento'],
      [
        code,
        'Apartamento en Laureles renovado',
        'Apartamento',
        '480000000',
        'Medellín',
        'Antioquia',
      ],
    ]
    const skip = await importAll(t, admin, 'properties', csvFile(rows))
    expect(skip.result).toEqual({ created: 0, updated: 0, skipped: 1, rejected: 0 })
    const upd = await importAll(t, admin, 'properties', csvFile(rows), { duplicateMode: 'update' })
    expect(upd.result).toEqual({ created: 0, updated: 1, skipped: 0, rejected: 0 })
    const [after] = await t.admin<{ title: string; price: string; address: string }[]>`
      select title, price, address from public.properties where tenant_id = ${A.tenantId} and property_code = ${code}`
    expect(after).toEqual({
      title: 'Apartamento en Laureles renovado',
      price: '480000000.00',
      address: 'Cra 70 # 1-2',
    })
  })

  it('La columna «Depósitos» se guarda (crear y actualizar por código)', async () => {
    const head = ['Código', 'Título', 'Tipo', 'Precio', 'Ciudad', 'Departamento', 'Depósitos']
    const created = await importAll(
      t,
      admin,
      'properties',
      csvFile([
        head,
        ['', 'Apartamento 302 con depósito', 'Apartamento', '350000000', 'Neiva', 'Huila', '1'],
      ]),
    )
    expect(created.result).toEqual({ created: 1, updated: 0, skipped: 0, rejected: 0 })
    const [row] = await t.admin<{ property_code: string; storage_rooms: number }[]>`
      select property_code, storage_rooms from public.properties
       where tenant_id = ${A.tenantId} and title = 'Apartamento 302 con depósito'`
    expect(row?.storage_rooms).toBe(1)
    const upd = await importAll(
      t,
      admin,
      'properties',
      csvFile([
        head,
        [
          row?.property_code ?? '',
          'Apartamento 302 con depósito',
          'Apartamento',
          '350000000',
          'Neiva',
          'Huila',
          '2',
        ],
      ]),
      { duplicateMode: 'update' },
    )
    expect(upd.result).toEqual({ created: 0, updated: 1, skipped: 0, rejected: 0 })
    const [after] = await t.admin<{ storage_rooms: number }[]>`
      select storage_rooms from public.properties
       where tenant_id = ${A.tenantId} and property_code = ${row?.property_code ?? ''}`
    expect(after?.storage_rooms).toBe(2)
  })

  it('efectos agrupados: un evento de outbox por lote, nunca uno por fila', async () => {
    const before = await t.admin<{ type: string }[]>`
      select type from public.outbox_events where tenant_id = ${A.tenantId}`
    expect(before.filter((e) => e.type === 'external_sync.requested')).toHaveLength(0)
    expect(before.filter((e) => e.type === 'import.batch_committed').length).toBeGreaterThan(0)
    // Sin IA ni Wasi/Notion configurados no se encola ningún trabajo por propiedad.
    expect(t.queue.pending.filter((j) => j.name === JOB_NAMES.externalSync)).toHaveLength(0)
  })
})
