import type { LeadNote, UserRole } from '@inmobiliaria/contracts'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { queryKeys } from '@/lib/query-keys'
import { LeadExportButton } from '../../../../src/features/leads/components/lead-export-button'
import { LeadTeamNotesCard } from '../../../../src/features/leads/components/lead-team-notes-card'
import { toLeadExportQuery } from '../../../../src/features/leads/export-csv'
import { makeSession } from '../../../support/utils'
import { renderWithSession, stubApi } from '../../settings/test-helpers'

/*
 * Notas del equipo con autor y fecha (ficha) y «Exportar» a CSV (listado): qué ve y qué
 * puede hacer cada rol, y que la descarga lleva los filtros activos de la pantalla.
 */

const LEAD = '0b8a8a4e-0000-4000-8000-0000000000aa'
const ME = '0b8a8a4e-0000-4000-8000-0000000000c1'
const note = (over: Partial<LeadNote>): LeadNote => ({
  id: '0b8a8a4e-0000-4000-8000-0000000000b1',
  leadId: LEAD,
  body: 'Prefiere visitas en la tarde',
  authorId: ME,
  authorName: 'Ana Gómez',
  authorAvatarUrl: null,
  createdAt: '2026-11-20T15:30:00.000Z',
  ...over,
})
const NOTES = [
  note({}),
  note({
    id: '0b8a8a4e-0000-4000-8000-0000000000b2',
    body: 'Llamar el lunes',
    authorId: '0b8a8a4e-0000-4000-8000-0000000000c2',
    authorName: 'Luis Mora',
    createdAt: '2026-11-19T10:00:00.000Z',
  }),
]

afterEach(() => vi.unstubAllGlobals())

async function renderNotes(role: UserRole, items = NOTES) {
  const api = stubApi({
    'GET /v1/leads/:id/notes': () => ({ body: { items } }),
    'POST /v1/leads/:id/notes': (c) => ({
      status: 201,
      body: note({
        id: '0b8a8a4e-0000-4000-8000-0000000000b3',
        body: (c.body as { body: string }).body,
      }),
    }),
    'DELETE /v1/leads/:id/notes/:noteId': () => ({
      body: { id: NOTES[0]?.id, deleted: true },
    }),
  })
  const { queryClient } = renderWithSession(
    <LeadTeamNotesCard leadId={LEAD} canWrite={role !== 'read_only'} />,
    { role },
  )
  // La persona de la sesión es la autora de la primera nota.
  const session = makeSession(role)
  queryClient.setQueryData(queryKeys.session, { ...session, user: { ...session.user, id: ME } })
  await screen.findByText('Llamar el lunes')
  return api
}

describe('Notas del equipo: autor y fecha', () => {
  it('cada nota muestra quién la escribió y cuándo', async () => {
    await renderNotes('admin')
    expect(screen.getByText('Ana Gómez')).toBeTruthy()
    expect(screen.getByText('Luis Mora')).toBeTruthy()
    const times = document.querySelectorAll('time')
    expect(times).toHaveLength(2)
    expect(times[0]?.getAttribute('datetime')).toBe('2026-11-20T15:30:00.000Z')
    expect(times[0]?.getAttribute('title')).toMatch(/2026|nov/i)
  })

  it('el administrador borra cualquiera; el asesor solo la suya; solo lectura ninguna ni escribe', async () => {
    const del = (n: string) => screen.queryByRole('button', { name: `Acciones de la nota de ${n}` })
    await renderNotes('admin')
    expect(del('Ana Gómez')).toBeTruthy()
    expect(del('Luis Mora')).toBeTruthy()
    expect(screen.getByLabelText('Nueva nota')).toBeTruthy()
    document.body.replaceChildren()

    await renderNotes('agent')
    expect(del('Ana Gómez')).toBeTruthy()
    expect(del('Luis Mora')).toBeNull()
    document.body.replaceChildren()

    await renderNotes('read_only')
    expect(del('Ana Gómez')).toBeNull()
    expect(screen.queryByLabelText('Nueva nota')).toBeNull()
    expect(screen.getByText('Llamar el lunes')).toBeTruthy()
  })

  it('agrega una nota (botón o Ctrl+Enter) y vacía el cuadro', async () => {
    const { calls } = await renderNotes('agent')
    const box = screen.getByLabelText('Nueva nota')
    const add = screen.getByRole('button', { name: 'Agregar nota' })
    expect((add as HTMLButtonElement).disabled).toBe(true)
    await userEvent.type(box, 'Quiere cochera doble')
    await userEvent.click(add)
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true))
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ body: 'Quiere cochera doble' })
    await waitFor(() => expect((box as HTMLTextAreaElement).value).toBe(''))
    await userEvent.type(box, 'Segunda nota{Control>}{Enter}{/Control}')
    await waitFor(() => expect(calls.filter((c) => c.method === 'POST')).toHaveLength(2))
  })

  it('confirma antes de eliminar', async () => {
    const { calls } = await renderNotes('admin')
    await userEvent.click(screen.getByRole('button', { name: 'Acciones de la nota de Luis Mora' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Eliminar' }))
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
    await userEvent.click(await screen.findByRole('button', { name: 'Eliminar' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE')).toBe(true))
  })
})

describe('Exportar leads a CSV', () => {
  it('solo lo ven administrador y asesor (leads:export_list)', () => {
    stubApi({})
    for (const [role, visible] of [
      ['admin', true],
      ['agent', true],
      ['read_only', false],
    ] as const) {
      const { unmount } = renderWithSession(<LeadExportButton search={{}} />, { role })
      expect(!!screen.queryByRole('button', { name: 'Exportar' })).toBe(visible)
      unmount()
    }
  })

  it('la consulta lleva los filtros y el orden de la pantalla, sin página', () => {
    expect(
      toLeadExportQuery({
        q: 'camila',
        status: 'won',
        source: 'whatsapp',
        assigned: 'me',
        sort: 'score',
        order: 'asc',
        page: 4,
      }),
    ).toEqual({
      status: 'won',
      source: 'whatsapp',
      channel: undefined,
      assignedTo: 'me',
      search: 'camila',
      verification: undefined,
      closeSuggestion: undefined,
      sort: 'score',
      order: 'asc',
    })
  })

  it('al pulsar descarga el archivo y avisa cuántos leads salieron', async () => {
    const urls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        urls.push(String(input))
        return new Response('Nombre;Teléfono\r\n', {
          headers: {
            'content-type': 'text/csv',
            'content-disposition': 'attachment; filename="leads-2026-11-30.csv"',
            'x-export-count': '12',
            'x-export-total': '12',
          },
        })
      }),
    )
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
    renderWithSession(<LeadExportButton search={{ status: 'won', q: 'ana' }} />)
    await userEvent.click(screen.getByRole('button', { name: 'Exportar' }))
    await waitFor(() => expect(urls).toHaveLength(1))
    const url = new URL(urls[0] ?? '', 'http://localhost')
    expect(url.pathname).toMatch(/\/v1\/leads\/export$/)
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      status: 'won',
      search: 'ana',
      sort: 'lastContactAt',
      order: 'desc',
    })
    expect(url.searchParams.has('page')).toBe(false)
    await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalled())
  })
})
