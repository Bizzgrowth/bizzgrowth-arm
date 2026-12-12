import { CONSENT_TEXTS, type DataImport } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildTestApp, type TestApp } from '../../../src/integrations/testing'
import { contactHash, contactHashKeys } from '../../../src/modules/data-rights/contact-hash'
import { type Client, cleanupTestData, registerTenant } from '../../support/int-app'
import { confirm, csvFile, importAll, preview, pump, uploadOk } from './imports.test-helper'

/*
 * leads y Ley 1581: la MISMA declaración del alta manual es obligatoria, queda una
 * evidencia por lead (canal `import`, usuario, fecha, IP, versión del texto) y los contactos
 * excluidos o con revocatoria / supresión NO se reimportan.
 */

let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let admin: Client

const leadsFile = () =>
  csvFile([
    ['Nombre', 'Celular', 'Correo', 'Etapa', 'Presupuesto máximo'],
    ['Andrés Mora', '3157654321', 'andres@x.co', 'Interesado', '480.000.000'],
    ['Excluida a mano', '3001110000', '', '', ''],
    ['Revocó', '3002220000', '', '', ''],
    ['Suprimida', '3003330000', '', '', ''],
    ['Correo repetido', '3004440000', 'ANDRES@X.CO', '', ''],
  ])

beforeAll(async () => {
  t = await buildTestApp()
  A = await registerTenant(t.app)
  admin = A.client
  // Exclusiones: a mano con teléfono, revocatoria con teléfono y supresión SOLO con huella.
  const key = contactHashKeys(t.deps.env)[0] as Buffer
  const hash = contactHash(key, A.tenantId, { channel: 'whatsapp', id: '+573003330000' })
  await t.admin`insert into public.excluded_contacts (tenant_id, phone, source, reason) values
    (${A.tenantId}, '+573001110000', 'manual', 'pidió no contactar'),
    (${A.tenantId}, '+573002220000', 'revocation', 'revocó por chat')`
  await t.admin`insert into public.excluded_contacts (tenant_id, phone, contact_hash, source, reason)
    values (${A.tenantId}, null, ${hash}, 'suppression', 'datos suprimidos')`
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('declaración de autorización (Ley 1581)', () => {
  let imp: DataImport

  it('la vista previa ya anticipa los excluidos y el duplicado del archivo', async () => {
    imp = await uploadOk(admin, 'leads', leadsFile())
    const p = (await preview(admin, imp)).body.data
    expect(p.excluded).toBe(3)
    expect(p.duplicatesInFile).toBe(1)
    expect(p.validRows).toBe(1)
  })

  it('sin la declaración NO se importan leads (400 con el mensaje del alta manual)', async () => {
    const res = await confirm(admin, imp)
    expect(res.status).toBe(400)
    expect(res.body.error.message).toBe(
      'Confirma que tienes la autorización del titular para tratar sus datos',
    )
    const bad = await confirm(admin, imp, { dataAuthorization: false })
    expect(bad.status).toBe(400)
    const [cnt] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.leads where tenant_id = ${A.tenantId}`
    expect(cnt?.n).toBe(0)
  })

  it('con la declaración: queda en cola', async () => {
    const res = await confirm(admin, imp, { dataAuthorization: true })
    expect(res.status).toBe(202)
    expect(res.body.data.status).toBe('queued')
  })
})

describe('resultado de la importación de leads', () => {
  it('procesa, rechaza con motivo y guarda la evidencia', async () => {
    await pump(t)
    const [row] = await t.admin<{ id: string }[]>`
      select id from public.data_imports where tenant_id = ${A.tenantId} and entity = 'leads' order by created_at limit 1`
    const done = (await admin.get<DataImport>(`/v1/imports/${row?.id}`)).body.data
    expect(done.status).toBe('completed')
    expect(done.result).toEqual({ created: 1, updated: 0, skipped: 0, rejected: 4 })
    const rejections = await t.admin<{ row_number: number; reason: string }[]>`
      select row_number, reason from public.data_import_rejections where import_id = ${done.id} order by row_number`
    expect(rejections.map((r) => r.reason)).toEqual([
      expect.stringContaining('lista de contactos excluidos'),
      expect.stringContaining('revocó la autorización'),
      expect.stringContaining('fueron suprimidos'),
      expect.stringContaining('repite la fila 2'),
    ])
    // De los excluidos solo queda la fila y el motivo (ni nombre ni celular).
    const cells = await t.admin<{ cells: string[] }[]>`
      select cells from public.data_import_rejections where import_id = ${done.id} order by row_number`
    expect(cells.slice(0, 3).map((c) => c.cells)).toEqual([[], [], []])
    expect(cells[3]?.cells[0]).toBe('Correo repetido')
    const [lead] = await t.admin<{ id: string; status: string; preferences: unknown }[]>`
      select id, status, preferences from public.leads where tenant_id = ${A.tenantId}`
    expect(lead?.status).toBe('interested')
    expect(lead?.preferences).toEqual({ budget_max: 480000000 })
    const evidence = await t.admin<
      {
        purpose: string
        channel: string
        consent_version: string
        declared_by: string
        ip: string | null
      }[]
    >`select purpose, channel, consent_version, declared_by, host(ip) as ip from public.consent_records
      where tenant_id = ${A.tenantId} and subject_id = ${lead?.id ?? null}`
    expect(evidence).toEqual([
      {
        purpose: 'manual_entry',
        channel: 'import',
        consent_version: CONSENT_TEXTS.manual_entry.version,
        declared_by: A.userId,
        ip: null,
      },
    ])
    const [decl] = await t.admin<
      { consent_version: string; declared_by: string; declared_at: Date }[]
    >`
      select consent_version, declared_by, declared_at from public.data_imports where id = ${done.id}`
    expect(decl?.consent_version).toBe(CONSENT_TEXTS.manual_entry.version)
    expect(decl?.declared_by).toBe(A.userId)
    expect(decl?.declared_at).toBeInstanceOf(Date)
  })

  it('modo actualizar: el lead existente (por celular o correo) se actualiza con nueva evidencia', async () => {
    const done = await importAll(
      t,
      admin,
      'leads',
      csvFile([
        ['Correo', 'Celular', 'Notas'],
        ['andres@x.co', '3157654321', 'Llamar en la tarde'],
      ]),
      { dataAuthorization: true, duplicateMode: 'update' },
    )
    expect(done.result).toEqual({ created: 0, updated: 1, skipped: 0, rejected: 0 })
    const [cnt] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.consent_records
      where tenant_id = ${A.tenantId} and channel = 'import'`
    expect(cnt?.n).toBe(2)
  })
})
