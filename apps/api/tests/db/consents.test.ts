import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { A, asTenant, attempt, B, type Clients, connect } from '../support/db/helpers'

/*
 * Estructura de seguridad de `consent_records` (migraciones 0190/0191): evidencia de
 * autorizaciones de datos, SOLO INSERCIÓN para todos los roles; RLS por inmobiliaria; las filas
 * sin tenant (autorizaciones ante la plataforma) solo las ve app_admin; app_public y app_report
 * no tienen acceso.
 */

let c: Clients

beforeAll(() => {
  c = connect()
})
afterAll(async () => {
  await c.close()
})

async function privileges(role: string) {
  const [row] = await c.owner<{ s: boolean; i: boolean; u: boolean; d: boolean; t: boolean }[]>`
    select has_table_privilege(${role}, 'public.consent_records', 'SELECT') as s,
           has_table_privilege(${role}, 'public.consent_records', 'INSERT') as i,
           has_table_privilege(${role}, 'public.consent_records', 'UPDATE') as u,
           has_table_privilege(${role}, 'public.consent_records', 'DELETE') as d,
           has_table_privilege(${role}, 'public.consent_records', 'TRUNCATE') as t`
  return row
}

const SHA = 'a'.repeat(64)

describe('consent_records', () => {
  it('privilegios: app_user y app_admin leen e insertan; nadie actualiza, borra ni trunca', async () => {
    for (const role of ['app_user', 'app_admin']) {
      expect(await privileges(role), role).toEqual({
        s: true,
        i: true,
        u: false,
        d: false,
        t: false,
      })
    }
    for (const role of ['app_public', 'app_report']) {
      expect(await privileges(role), role).toEqual({
        s: false,
        i: false,
        u: false,
        d: false,
        t: false,
      })
    }
  })

  it('RLS: cada inmobiliaria ve solo las suyas; las de la plataforma (sin tenant) ninguna', async () => {
    await c.admin`
      insert into public.consent_records
        (tenant_id, subject_type, purpose, channel, consent_version, text_sha256, document,
         document_version)
      values (null, 'partner_request', 'partner_request', 'web', 'publica-solicitud/1', ${SHA},
              'privacy', '2.0')`
    await asTenant(c.app, { ...A(), role: 'read_only' }, async (tx) => {
      const rows = await tx<{ tenant_id: string | null }[]>`
        select tenant_id from public.consent_records`
      expect(rows.length).toBeGreaterThan(0)
      expect(rows.every((r) => r.tenant_id === A().tenantId)).toBe(true)
    })
  })

  it('app_user no inserta en otra inmobiliaria ni sin permiso de escritura', async () => {
    const insert = (tenantId: string) =>
      `insert into public.consent_records
        (tenant_id, subject_type, purpose, channel, consent_version, text_sha256, document,
         document_version)
       values ('${tenantId}', 'lead', 'portal_interest', 'web', 'portal-contacto/1', '${SHA}',
               'privacy', '2.0')`
    await asTenant(c.app, { ...A(), role: 'agent' }, async (tx) => {
      const other = await attempt(tx, insert(B().tenantId))
      expect(other.ok ? 'ok' : other.code).toBe('42501')
    })
    await asTenant(c.app, { ...A(), role: 'read_only' }, async (tx) => {
      const ro = await attempt(tx, insert(A().tenantId))
      expect(ro.ok ? 'ok' : ro.code).toBe('42501')
    })
  })

  it('valores fuera de catálogo y huellas mal formadas se rechazan', async () => {
    await expect(
      c.admin`insert into public.consent_records
        (tenant_id, subject_type, purpose, channel, consent_version, text_sha256, document,
         document_version)
        values (${A().tenantId}, 'lead', 'marketing', 'web', 'x/1', ${SHA}, 'privacy', '2.0')`,
    ).rejects.toThrow(/consent_records_purpose_check/)
    await expect(
      c.admin`insert into public.consent_records
        (tenant_id, subject_type, purpose, channel, consent_version, text_sha256, document,
         document_version)
        values (${A().tenantId}, 'lead', 'portal_interest', 'web', 'x/1', 'abc', 'privacy', '2.0')`,
    ).rejects.toThrow(/consent_records_sha256_check/)
  })

  it('el dueño tampoco la modifica: RLS forzada (0 filas) y trigger de guarda en TRUNCATE', async () => {
    // El superusuario (sin RLS) choca con el trigger por fila: tests/modules/consents.
    const updated = await c.owner`update public.consent_records set ip = null`
    expect(updated.count).toBe(0)
    const deleted = await c.owner`delete from public.consent_records`
    expect(deleted.count).toBe(0)
    await expect(c.owner`truncate public.consent_records`).rejects.toThrow(/solo inserción/)
  })
})
