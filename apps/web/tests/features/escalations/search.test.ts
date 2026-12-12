import { describe, expect, it } from 'vitest'
import { validateEscalationsSearch } from '../../../src/features/escalations/search'

describe('validateEscalationsSearch', () => {
  it('acepta filtros válidos de la URL', () => {
    expect(
      validateEscalationsSearch({
        status: 'in_progress',
        priority: 'critical',
        category: 'plomeria',
        assigned: 'me',
        propertyId: 'b2e5f8a1-2222-4b3c-9d4e-000000000001',
        q: '  fuga ',
        page: '3',
      }),
    ).toEqual({
      status: 'in_progress',
      priority: 'critical',
      category: 'plomeria',
      assigned: 'me',
      propertyId: 'b2e5f8a1-2222-4b3c-9d4e-000000000001',
      q: 'fuga',
      page: 3,
    })
  })

  it('descarta valores desconocidos o inseguros', () => {
    const r = validateEscalationsSearch({
      status: 'borrada',
      priority: 'urgente',
      category: 'x',
      assigned: 'alguien',
      propertyId: '1; drop table',
      q: '   ',
      page: '-2',
    })
    expect(r).toEqual({
      status: undefined,
      priority: undefined,
      category: undefined,
      assigned: undefined,
      propertyId: undefined,
      q: undefined,
      page: undefined,
    })
  })
})
