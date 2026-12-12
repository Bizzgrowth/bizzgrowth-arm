import type { UserRole } from '@inmobiliaria/contracts'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { API_BASE } from '@/lib/env'
import { queryKeys } from '@/lib/query-keys'
import { leads } from '@/mocks/handlers/crm-seed'
import { dataRightsHandlers } from '@/mocks/handlers/data-rights'
import { LeadDataRightsCard } from '../../../../src/features/leads/components/lead-data-rights-card'
import { exportFileName } from '../../../../src/features/leads/data-rights'
import { createTestQueryClient, makeSession, renderWithRouter } from '../../../support/utils'

/*
 * "Derechos del titular" en la ficha del lead (Ley 1581). Paridad con la API: solo lectura
 * ve las solicitudes sin acciones; el asesor registra/prorroga/cierra; solo el administrador
 * exporta y suprime (confirmación escribiendo SUPRIMIR).
 */

const server = setupServer(...dataRightsHandlers)
beforeAll(() => server.listen())
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

// El cuarto lead del seed de demostración tiene una consulta en trámite.
const LEAD = leads[3]
if (!LEAD) throw new Error('seed sin leads')

async function renderCard(role: UserRole, leadId = LEAD?.id ?? '') {
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, makeSession(role))
  return renderWithRouter(<LeadDataRightsCard leadId={leadId} leadName="Titular" />, {
    queryClient,
  })
}

describe('LeadDataRightsCard', () => {
  it('solo lectura: ve la consulta en trámite y su vencimiento, sin acciones', async () => {
    await renderCard('read_only')
    const item = await screen.findByTestId('data-request')
    expect(within(item).getByText('Consulta en trámite')).toBeTruthy()
    expect(within(item).getByText('Conocer sus datos')).toBeTruthy()
    expect(within(item).getByText(/Vence el/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Registrar/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Cerrar trámite/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Exportar datos/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Suprimir datos/ })).toBeNull()
  })

  it('asesor: registra, prorroga y cierra; no exporta ni suprime', async () => {
    await renderCard('agent')
    await screen.findByTestId('data-request')
    expect(screen.getByRole('button', { name: /Registrar/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Prorrogar/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Exportar datos/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Suprimir datos/ })).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: /Cerrar trámite/ }))
    const dialog = await screen.findByRole('dialog')
    const confirm = within(dialog).getByRole('button', { name: 'Cerrar trámite' })
    expect((confirm as HTMLButtonElement).disabled).toBe(true)
    await userEvent.type(
      within(dialog).getByLabelText(/Respuesta dada al titular/),
      'Se le enviaron sus datos por correo.',
    )
    await userEvent.click(confirm)
    expect(await screen.findByText(/Consulta cerrada/)).toBeTruthy()
    expect(screen.getByText(/Respuesta: Se le enviaron sus datos por correo\./)).toBeTruthy()
  })

  it('administrador: suprimir exige escribir SUPRIMIR y explica qué se borra y qué se conserva', async () => {
    let suppressed = ''
    server.use(
      http.post(`${API_BASE}/v1/leads/:id/suppress`, async ({ params, request }) => {
        suppressed = `${String(params.id)}:${JSON.stringify(await request.json())}`
        return HttpResponse.json({
          success: true,
          data: {
            leadId: params.id,
            suppressed: true,
            removed: {
              conversations: 0,
              messages: 0,
              appointments: 0,
              escalations: 0,
              files: 0,
              traces: 0,
            },
            excludedIdentities: 1,
          },
        })
      }),
    )
    const { router } = await renderCard('admin')
    expect(await screen.findByRole('button', { name: /Exportar datos/ })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: /Suprimir datos/ }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Se borra')).toBeTruthy()
    expect(within(dialog).getByText(/Se conserva/)).toBeTruthy()
    const go = within(dialog).getByRole('button', { name: 'Suprimir definitivamente' })
    expect((go as HTMLButtonElement).disabled).toBe(true)
    await userEvent.type(within(dialog).getByLabelText(/para confirmar/), 'suprimir')
    expect((go as HTMLButtonElement).disabled).toBe(true)
    await userEvent.clear(within(dialog).getByLabelText(/para confirmar/))
    await userEvent.type(within(dialog).getByLabelText(/para confirmar/), 'SUPRIMIR')
    await userEvent.click(go)
    await waitFor(() => expect(suppressed).toBe(`${LEAD?.id}:{"confirmation":"SUPRIMIR"}`))
    await waitFor(() => expect(router.state.location.pathname).toBe('/leads'))
  })

  it('nombre del archivo exportado sin tildes ni espacios', () => {
    expect(
      exportFileName({
        lead: { name: 'Daniela Cárdenas Peña', phone: null, id: 'x' },
        generatedAt: '2026-11-10T15:00:00.000Z',
      }),
    ).toBe('datos-titular-daniela-cardenas-pena-2026-11-10.json')
  })
})
