import { describe, expect, it } from 'vitest'
import {
  activeLeadFilterCount,
  leadSortPatch,
  leadSortValue,
  toLeadCountsQuery,
  toLeadListQuery,
  validateLeadSearch,
} from '../../../src/features/leads/search'

describe('validateLeadSearch (URL → filtros)', () => {
  it('sin parámetros devuelve los valores por defecto (nada en la URL)', () => {
    expect(validateLeadSearch({})).toEqual({
      view: undefined,
      page: undefined,
      q: undefined,
      status: undefined,
      source: undefined,
      assigned: undefined,
      sort: undefined,
      order: undefined,
    })
  })

  it('acepta filtros válidos; de varios estados (enlaces antiguos) toma el primero válido', () => {
    const s = validateLeadSearch({
      view: 'table',
      page: '3',
      q: '  Daniela ',
      status: 'qualified,new,foo',
      source: 'whatsapp',
      assigned: 'me',
      sort: 'score',
      order: 'asc',
    })
    expect(s).toMatchObject({
      view: 'table',
      page: 3,
      q: 'Daniela',
      status: 'qualified',
      source: 'whatsapp',
      assigned: 'me',
      sort: 'score',
      order: 'asc',
    })
    expect(validateLeadSearch({ status: ['nada', 'won', 'lost'] }).status).toBe('won')
    expect(validateLeadSearch({ status: 'negotiating' }).status).toBe('negotiating')
  })

  it('descarta valores inválidos', () => {
    const s = validateLeadSearch({
      view: 'board',
      page: '-2',
      status: 'nope',
      source: 'fax',
      assigned: 'cualquiera',
      sort: 'phone',
      order: 'up',
    })
    expect(s).toEqual(validateLeadSearch({}))
  })

  it('acepta un uuid de asesor', () => {
    const id = '00000000-0000-4000-8000-000000001002'
    expect(validateLeadSearch({ assigned: id }).assigned).toBe(id)
  })
})

describe('filtros → query de la API', () => {
  it('traduce los nombres de la URL a los del contrato', () => {
    const q = toLeadListQuery({
      page: 2,
      q: 'ana',
      status: 'won',
      source: 'web',
      assigned: 'unassigned',
      sort: 'name',
    })
    expect(q).toEqual({
      page: 2,
      pageSize: 20,
      status: 'won',
      source: 'web',
      assignedTo: 'unassigned',
      search: 'ana',
      sort: 'name',
      order: 'asc',
    })
  })

  it('orden por defecto: último contacto descendente', () => {
    expect(toLeadListQuery({})).toMatchObject({ page: 1, sort: 'lastContactAt', order: 'desc' })
  })

  it('los conteos por estado usan búsqueda, origen y asesor (sin estado ni página)', () => {
    expect(
      toLeadCountsQuery({ assigned: 'me', q: 'x', source: 'web', status: 'won', page: 3 }),
    ).toEqual({ assignedTo: 'me', search: 'x', source: 'web' })
  })

  it('orden: valor del selector ↔ URL (los valores por defecto no se escriben)', () => {
    expect(leadSortValue({})).toBe('lastContactAt:desc')
    expect(leadSortValue({ sort: 'name' })).toBe('name:asc')
    expect(leadSortPatch('score:desc')).toEqual({ sort: 'score', order: undefined })
    expect(leadSortPatch('name:asc')).toEqual({ sort: 'name', order: undefined })
    expect(leadSortPatch('lastContactAt:desc')).toEqual({ sort: undefined, order: undefined })
    expect(leadSortPatch('createdAt:asc')).toEqual({ sort: 'createdAt', order: 'asc' })
  })

  it('cuenta filtros activos', () => {
    expect(activeLeadFilterCount({ q: 'x' })).toBe(0)
    expect(activeLeadFilterCount({ status: 'new', assigned: 'me' })).toBe(2)
    expect(activeLeadFilterCount({ verification: 'unverified', review: 'close' })).toBe(2)
  })

  it('verificación y cierre sugerido viajan al listado y a los conteos', () => {
    const s = validateLeadSearch({ verification: 'unverified', review: 'close' })
    expect(s).toMatchObject({ verification: 'unverified', review: 'close' })
    expect(validateLeadSearch({ verification: 'todos', review: 'x' })).toMatchObject({
      verification: undefined,
      review: undefined,
    })
    expect(toLeadListQuery(s)).toMatchObject({
      verification: 'unverified',
      closeSuggestion: 'pending',
    })
    expect(toLeadCountsQuery(s)).toMatchObject({
      verification: 'unverified',
      closeSuggestion: 'pending',
    })
  })
})
