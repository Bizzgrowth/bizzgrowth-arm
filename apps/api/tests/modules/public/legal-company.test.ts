import { LEGAL_COMPANY_FIELDS, parseLegalConfig } from '@inmobiliaria/contracts'
import { describe, expect, it } from 'vitest'
import { loadEnv } from '../../../src/config/env'
import { publicLegalRoutes } from '../../../src/modules/public/legal-company'
import { testEnv } from '../../../src/test-env'

/** Datos legales del operador: salen de variables `LEGAL_*`, sin sesión y sin datos por defecto. */
async function fetchConfig(extra: Record<string, string> = {}) {
  const env = loadEnv({ ...testEnv, ...extra })
  const res = await publicLegalRoutes({ env }).request('/legal-company')
  expect(res.status).toBe(200)
  const body = (await res.json()) as { success: boolean; data: unknown }
  expect(body.success).toBe(true)
  return parseLegalConfig(body.data)
}

describe('GET /public/legal-company', () => {
  it('sin variables no hay ningún dato y la plantilla no está revisada', async () => {
    const cfg = await fetchConfig()
    for (const f of LEGAL_COMPANY_FIELDS) expect(cfg.company[f]).toBeNull()
    expect(cfg.reviewed).toBe(false)
  })

  it('publica los datos configurados por el operador', async () => {
    const cfg = await fetchConfig({
      LEGAL_COMPANY_NAME: ' Operador Ejemplo S.A.S. ',
      LEGAL_COMPANY_ID: 'NIT 900.000.000-0',
      LEGAL_COMPANY_ADDRESS: 'Calle 1 # 2-3',
      LEGAL_COMPANY_CITY: 'Bogotá D.C., Colombia',
      LEGAL_COMPANY_JURISDICTION: 'Bogotá D.C., Colombia',
      LEGAL_DATA_EMAIL: 'datos@ejemplo.com',
      LEGAL_COMPANY_PHONE: '+57 300 000 0000',
      LEGAL_REVIEWED: 'true',
    })
    expect(cfg.company.razonSocial).toBe('Operador Ejemplo S.A.S.')
    expect(cfg.company.correoDatos).toBe('datos@ejemplo.com')
    expect(cfg.reviewed).toBe(true)
  })

  it('una variable vacía cuenta como no configurada', async () => {
    const cfg = await fetchConfig({ LEGAL_COMPANY_NAME: '' })
    expect(cfg.company.razonSocial).toBeNull()
  })
})
