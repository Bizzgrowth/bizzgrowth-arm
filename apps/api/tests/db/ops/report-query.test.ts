import { fieldRulesFor } from '@inmobiliaria/contracts'
import { describe, expect, it } from 'vitest'
import {
  assertNoQualifiedNames,
  maskedRelations,
  ReportQueryError,
} from '../../../src/db/ops/report-query'

describe('maskedRelations (SEC-07): tablas sombreadas con los contactos enmascarados', () => {
  it('read_only: CTE para leads, owners y users con cada columna de contacto enmascarada', () => {
    const rules = fieldRulesFor('read_only', 'dashboard')
    expect(rules).not.toBeNull()
    const sql = maskedRelations(rules ?? {}) ?? ''
    expect(sql.startsWith('with ')).toBe(true)
    for (const t of ['leads', 'owners', 'users']) {
      expect(sql).toContain(`"${t}" as not materialized (select `)
    }
    expect(sql).toContain('from public."owners")')
    expect(sql).toContain('from public."users")')
    // sin los contactos que aún no responden.
    expect(sql).toContain('from public."leads" where lead_since is not null)')
    // Ni tablas sin contactos ni columnas sin GRANT.
    expect(sql).not.toContain('"properties" as')
    expect(sql).not.toContain('approval_token')
    // Las columnas de contacto solo salen a través de la máscara, nunca tal cual.
    for (const col of ['phone', 'email', 'channel_handle', 'contact_phones']) {
      expect(sql).toMatch(new RegExp(`(?:end|null::text) as "${col}"`))
      expect(sql).not.toMatch(new RegExp(`(?:select |, )"${col}"(?:,| from)`))
    }
  })

  it('roles sin reglas de campos: solo `leads` sombreado (sin contactos), sin máscaras', () => {
    expect(fieldRulesFor('admin', 'dashboard')).toBeNull()
    const sql = maskedRelations({}) ?? ''
    expect(sql).toMatch(
      /^with "leads" as not materialized \(select .* from public\."leads" where lead_since is not null\)$/s,
    )
    expect(sql).toContain('"phone"')
    expect(sql).not.toContain('"owners" as')
    expect(sql).not.toContain('•')
  })

  it('rechaza nombres calificados con esquema (falla cerrado)', () => {
    for (const q of [
      'select * from public.leads',
      'select * from "public" . "leads"',
      'select * from PUBLIC.leads',
    ]) {
      expect(() => assertNoQualifiedNames(q), q).toThrow(ReportQueryError)
    }
    expect(() => assertNoQualifiedNames('select publico from leads')).not.toThrow()
  })
})
