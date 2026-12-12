import { type LeadDetail, leadDetailSchema } from '@inmobiliaria/contracts'
import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { api } from '@/lib/api-client'
import { API_BASE } from '@/lib/env'
import { leads } from '@/mocks/handlers/crm-seed'
import { leadHandlers } from '@/mocks/handlers/leads'
import { LeadReviewBadges } from '../../../../src/features/leads/components/lead-review-badges'
import { LeadReviewPanel } from '../../../../src/features/leads/components/lead-review-panel'
import { createTestQueryClient } from '../../../support/utils'

/*
 * El asistente solo SUGIERE cierres (el equipo confirma o descarta con la evidencia a la
 * vista) y los "Me interesa" del portal sin verificar se marcan y se validan a mano.
 */

const SUGGESTION_ID = '0b7f4c1e-3d5a-4b8e-9c2f-1a2b3c4d5e6f'
const calls: { path: string; body: unknown }[] = []
const server = setupServer(...leadHandlers)
beforeAll(() => server.listen())
afterEach(() => {
  server.resetHandlers()
  calls.splice(0)
})
afterAll(() => server.close())

async function baseLead(): Promise<LeadDetail> {
  const first = leads[0]
  if (!first) throw new Error('seed sin leads')
  return api.get(`/v1/leads/${first.id}`, { schema: leadDetailSchema })
}

const suggested = (lead: LeadDetail): LeadDetail => ({
  ...lead,
  closeSuggestion: {
    id: SUGGESTION_ID,
    suggestedStatus: 'won',
    reason: 'Dice que ya firmó la promesa',
    evidence: {
      text: 'Ya firmamos la promesa de compraventa',
      at: '2026-11-08T15:30:00.000Z',
      messageId: null,
    },
    createdAt: '2026-11-08T15:31:00.000Z',
  },
})

/** Responde las acciones de revisión con el lead resuelto y guarda lo que se envió. */
function captureReview(lead: LeadDetail) {
  const done = { ...lead, closeSuggestion: null, verified: true, verifiedVia: 'advisor' as const }
  server.use(
    http.post(`${API_BASE}/v1/leads/:id/:action`, async ({ request, params }) => {
      calls.push({ path: `${params.id}/${params.action}`, body: await request.json() })
      return HttpResponse.json({ success: true, data: done })
    }),
    http.post(`${API_BASE}/v1/leads/:id/close-suggestion/:action`, async ({ request, params }) => {
      calls.push({
        path: `${params.id}/close-suggestion/${params.action}`,
        body: await request.json(),
      })
      return HttpResponse.json({
        success: true,
        data: { ...done, status: params.action === 'confirm' ? 'won' : lead.status },
      })
    }),
  )
}

function renderPanel(lead: LeadDetail, canWrite = true) {
  return render(
    <QueryClientProvider client={createTestQueryClient()}>
      <LeadReviewPanel lead={lead} canWrite={canWrite} />
    </QueryClientProvider>,
  )
}

describe('cierre sugerido por el asistente', () => {
  it('muestra la sugerencia con la evidencia y confirma con el id que se vio', async () => {
    const lead = suggested(await baseLead())
    captureReview(lead)
    renderPanel(lead)
    const notice = screen.getByTestId('lead-close-suggestion')
    expect(notice.textContent).toContain('sugiere marcarlo como «Ganado»')
    expect(notice.textContent).toContain('El estado no ha cambiado')
    expect(notice.textContent).toContain('«Ya firmamos la promesa de compraventa»')
    expect(notice.textContent).toContain('Motivo: Dice que ya firmó la promesa')
    expect(notice.textContent).toMatch(/Lo escribió el cliente el 8 de nov/)
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar como Ganado' }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toEqual({
      path: `${lead.id}/close-suggestion/confirm`,
      body: { suggestionId: SUGGESTION_ID },
    })
  })

  it('descartar envía la acción dismiss', async () => {
    const lead = suggested(await baseLead())
    captureReview(lead)
    renderPanel(lead)
    await userEvent.click(screen.getByRole('button', { name: 'Descartar' }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]?.path).toBe(`${lead.id}/close-suggestion/dismiss`)
  })

  it('sin permiso de escritura: ve el aviso pero no los botones', async () => {
    renderPanel(suggested(await baseLead()), false)
    expect(screen.getByTestId('lead-close-suggestion')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })
})

describe('cliente sin verificar', () => {
  it('explica por qué no cuenta y se valida a mano', async () => {
    const lead = { ...(await baseLead()), verified: false, verifiedAt: null, verifiedVia: null }
    captureReview(lead)
    renderPanel(lead)
    expect(screen.getByTestId('lead-unverified').textContent).toContain('No cuenta en las métricas')
    await userEvent.click(screen.getByRole('button', { name: 'Validar cliente' }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]?.path).toBe(`${lead.id}/verify`)
  })

  it('verificado y sin sugerencias: no muestra nada', async () => {
    const { container } = renderPanel(await baseLead())
    expect(container.innerHTML).toBe('')
  })

  it('insignias: "Sin verificar" y "Cierre sugerido"', async () => {
    const lead = { ...suggested(await baseLead()), verified: false }
    render(<LeadReviewBadges lead={lead} compact />)
    expect(screen.getByText('Sin verificar')).toBeTruthy()
    expect(screen.getByText('Cierre sugerido')).toBeTruthy()
  })
})
