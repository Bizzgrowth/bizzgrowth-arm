import { CONSENT_TEXTS, LEGAL_DOCUMENTS } from '@inmobiliaria/contracts/legal'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { API_BASE } from '@/lib/env'
import { queryKeys } from '@/lib/query-keys'
import { LegalAcceptancePage } from '../../../../src/features/auth/components/legal-acceptance-page'
import { axeViolations } from '../../../support/axe'
import { createTestQueryClient, makeSession, renderWithRouter } from '../../../support/utils'

/*
 * Pantalla de aceptación de los términos de la propia cuenta. La casilla nunca viene
 * marcada, muestra el texto exacto y los enlaces; sin marcarla no se envía nada; al aceptar
 * envía la versión leída, refresca la sesión y vuelve al destino; solo se puede salir cerrando
 * sesión.
 */

const mocks = vi.hoisted(() => ({ signOut: vi.fn() }))
vi.mock('../../../../src/features/auth/auth-client', () => ({
  authClient: { signOut: mocks.signOut },
  authErrorMessage: (e: { message?: string; code?: string }) => e.message ?? e.code ?? 'error',
}))
const toasts = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), toasts) }))

const URL = `${API_BASE}/v1/users/me/legal-acceptance`
const RULES = ['label', 'aria-valid-attr-value', 'button-name', 'aria-allowed-attr', 'link-name']

let bodies: unknown[] = []
let status = 200
const server = setupServer(
  http.post(URL, async ({ request }) => {
    bodies.push(await request.json())
    if (status !== 200) {
      return HttpResponse.json(
        { success: false, error: { code: 'CONFLICT', message: 'El texto se actualizó' } },
        { status },
      )
    }
    return HttpResponse.json({
      success: true,
      data: {
        consentVersion: CONSENT_TEXTS.panel_account.version,
        documentVersion: LEGAL_DOCUMENTS.terms.version,
        alreadyAccepted: false,
      },
    })
  }),
  http.get(`${API_BASE}/auth/get-session`, () =>
    HttpResponse.json({ ...makeSession('agent'), session: { id: 's1', expiresAt: '2030-01-01' } }),
  ),
)
beforeAll(() => server.listen())
afterEach(() => server.resetHandlers())
afterAll(() => server.close())
beforeEach(() => {
  bodies = []
  status = 200
  mocks.signOut.mockReset()
  toasts.error.mockReset()
})

async function renderPage(redirectTo?: string) {
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, {
    ...makeSession('agent'),
    session: { id: 's1', expiresAt: new Date('2030-01-01'), legalAcceptanceRequired: true },
  })
  return renderWithRouter(<LegalAcceptancePage redirectTo={redirectTo} />, { queryClient })
}

describe('LegalAcceptancePage', () => {
  it('casilla sin marcar con el texto exacto, enlaces y la cuenta; accesible', async () => {
    const { container } = await renderPage()
    expect(
      screen.getByRole('heading', { level: 1, name: /acepta los términos de tu cuenta/ }),
    ).toBeTruthy()
    const box = screen.getByRole('checkbox', { name: /Acepto los términos/ })
    expect(box.getAttribute('aria-checked')).toBe('false')
    expect(box.getAttribute('aria-required')).toBe('true')
    expect(screen.getByText(CONSENT_TEXTS.panel_account.text)).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Términos y condiciones' }).getAttribute('href')).toBe(
      '/terms',
    )
    expect(
      screen.getByRole('link', { name: 'Política de datos personales' }).getAttribute('href'),
    ).toBe('/privacy')
    expect(screen.getByText('ana@sol.co')).toBeTruthy()
    expect(await axeViolations(container, RULES)).toEqual([])
  })

  it('sin marcar la casilla no se envía y se explica por qué', async () => {
    await renderPage()
    await userEvent.click(screen.getByRole('button', { name: 'Aceptar y continuar' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/debes aceptar/)
    expect(
      screen.getByRole('checkbox', { name: /Acepto los términos/ }).getAttribute('aria-invalid'),
    ).toBe('true')
    expect(bodies).toEqual([])
  })

  it('al aceptar envía la versión leída y vuelve al destino pedido', async () => {
    const { router } = await renderPage('/leads?stage=new')
    await userEvent.click(screen.getByRole('checkbox', { name: /Acepto los términos/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Aceptar y continuar' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/leads'))
    expect(bodies).toEqual([
      { accepted: true, consentVersion: CONSENT_TEXTS.panel_account.version },
    ])
    expect(toasts.success).toHaveBeenCalled()
  })

  it('si el texto cambió (409) avisa que recargue y no sale de la pantalla', async () => {
    status = 409
    const { router } = await renderPage()
    await userEvent.click(screen.getByRole('checkbox', { name: /Acepto los términos/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Aceptar y continuar' }))
    await waitFor(() => expect(toasts.error).toHaveBeenCalled())
    expect(toasts.error.mock.calls[0]?.[0]).toMatch(/se actualizó/)
    expect(router.state.location.pathname).toBe('/')
  })

  it('la única salida sin aceptar es cerrar sesión', async () => {
    mocks.signOut.mockResolvedValue({ data: { success: true }, error: null })
    const { router } = await renderPage()
    const links = screen.getAllByRole('link').map((a) => a.getAttribute('href'))
    expect(links.sort()).toEqual(['/privacy', '/terms'])
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }))
    await waitFor(() => expect(mocks.signOut).toHaveBeenCalledOnce())
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
  })
})
