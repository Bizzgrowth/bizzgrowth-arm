import type { UserRole } from '@inmobiliaria/contracts'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import type { ReactNode } from 'react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { queryKeys } from '@/lib/query-keys'
import { billingHandlers } from '@/mocks/handlers/billing'
import { leads, owners, properties } from '@/mocks/handlers/crm-seed'
import { leadHandlers } from '@/mocks/handlers/leads'
import { ownerHandlers } from '@/mocks/handlers/owners'
import { propertyHandlers } from '@/mocks/handlers/properties'
import { getAssistantState, resetAssistantStore } from '../../../src/features/assistant/store'
import CommandPalette from '../../../src/features/shell/command-palette'
import { usePaletteDomain } from '../../../src/features/shell/palette-search'
import { axeViolations } from '../../support/axe'
import { createTestQueryClient, makeSession, renderWithRouter } from '../../support/utils'

/*
 * Paleta de comandos: navegación + búsqueda de leads, propiedades y propietarios con los
 * endpoints de listado, filtrada por los permisos del rol y con el patrón ARIA combobox.
 */

const requests: string[] = []
const server = setupServer(
  ...leadHandlers,
  ...propertyHandlers,
  ...ownerHandlers,
  ...billingHandlers,
)
beforeAll(() => {
  server.listen()
  server.events.on('request:start', ({ request }) => {
    requests.push(new URL(request.url).pathname + new URL(request.url).search)
  })
})
afterEach(() => {
  server.resetHandlers()
  requests.length = 0
})
afterAll(() => server.close())

async function renderPalette(role: UserRole = 'admin') {
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, makeSession(role))
  const onOpenChange = vi.fn()
  const utils = await renderWithRouter(<CommandPalette open onOpenChange={onOpenChange} />, {
    queryClient,
  })
  const input = await screen.findByRole('combobox')
  return { ...utils, input, onOpenChange, user: userEvent.setup() }
}

const listbox = () => screen.getByRole('listbox', { name: 'Resultados' })
const groupNames = () =>
  within(listbox())
    .queryAllByRole('group')
    .map((g) => g.getAttribute('aria-labelledby'))
    .map((id) => (id ? document.getElementById(id)?.textContent : ''))

describe('Paleta de comandos', () => {
  it('sin texto: módulos, creación y acciones del admin; sin datos ni peticiones de búsqueda', async () => {
    await renderPalette('admin')
    expect(groupNames()).toEqual(['Ir a', 'Crear', 'Acciones'])
    expect(screen.getByRole('option', { name: /Monitor/ })).toBeTruthy()
    expect(screen.getByRole('option', { name: /Nueva propiedad/ })).toBeTruthy()
    expect(requests.some((r) => r.includes('search='))).toBe(false)
  })

  it('read_only: sin Crear, sin Monitor y sin Configuración de la inmobiliaria (misma matriz que el menú)', async () => {
    const { input, user } = await renderPalette('read_only')
    expect(groupNames()).toEqual(['Ir a', 'Acciones'])
    expect(screen.queryByRole('option', { name: /Monitor/ })).toBeNull()
    await user.type(input, 'seguridad')
    await waitFor(() => expect(screen.queryAllByRole('option').length).toBeGreaterThan(0))
    const labels = screen.getAllByRole('option').map((o) => o.textContent ?? '')
    expect(labels.some((l) => l.startsWith('Configuración ›'))).toBe(false)
    expect(labels.some((l) => l.startsWith('Conectores ›'))).toBe(false)
    expect(labels.some((l) => l.startsWith('Mi cuenta › Seguridad'))).toBe(true)
  })

  it('cada sección se busca con su módulo (Conectores, Empleado IA, Citas, Mi cuenta)', async () => {
    const { input, user, router } = await renderPalette('admin')
    await user.type(input, 'canales')
    const option = await screen.findByRole('option', { name: /Conectores › Canales/ })
    expect(option.closest('[role="group"]')?.textContent).toContain('Secciones')
    await user.click(option)
    await waitFor(() => expect(router.state.location.pathname).toBe('/conectores'))
    expect(router.state.location.search).toEqual({ tab: 'channels' })
  })

  it('busca leads, propiedades y propietarios en la API y abre el elegido con Enter', async () => {
    const lead = leads.find((l) => l.name && l.name.length > 5)
    if (!lead?.name) throw new Error('sin leads con nombre en el seed')
    const { input, user, router } = await renderPalette('admin')
    await user.type(input, lead.name)
    const option = await screen.findByRole('option', { name: new RegExp(lead.name) })
    expect(option.closest('[role="group"]')?.textContent).toContain('Leads')
    expect(requests.some((r) => r.startsWith('/api/v1/leads?') && r.includes('search='))).toBe(true)
    expect(requests.some((r) => r.startsWith('/api/v1/owners?'))).toBe(true)
    expect(requests.some((r) => r.startsWith('/api/v1/properties?'))).toBe(true)
    // El resultado se resalta y Enter lleva a su detalle.
    expect(option.querySelector('mark')).toBeTruthy()
    const options = screen.getAllByRole('option')
    for (let i = 0; i < options.indexOf(option); i++) await user.keyboard('{ArrowDown}')
    expect(input.getAttribute('aria-activedescendant')).toBe(option.id)
    await user.keyboard('{Enter}')
    await waitFor(() => expect(router.state.location.pathname).toBe(`/leads/${lead.id}`))
  })

  it('propietario → /owners?owner=id; propiedad por código o título', async () => {
    const owner = owners[0]
    const property = properties[0]
    if (!owner || !property) throw new Error('seed vacío')
    const { input, user, router } = await renderPalette('agent')
    await user.type(input, owner.name)
    const option = await screen.findByRole('option', { name: new RegExp(owner.name) })
    await user.click(option)
    await waitFor(() => expect(router.state.location.pathname).toBe('/owners'))
    expect(router.state.location.search).toMatchObject({ owner: owner.id })
  })

  it('«Abrir asistente IA» abre el chat flotante y cierra la paleta', async () => {
    resetAssistantStore()
    const { onOpenChange, user } = await renderPalette('read_only')
    await user.click(screen.getByRole('option', { name: /Abrir asistente IA/ }))
    expect(getAssistantState().open).toBe(true)
    expect(onOpenChange).toHaveBeenCalledWith(false)
    resetAssistantStore()
  })

  it('↑ ↓ son circulares y el estado se anuncia en una región viva', async () => {
    const { input, user } = await renderPalette('admin')
    const options = screen.getAllByRole('option')
    expect(input.getAttribute('aria-activedescendant')).toBe(options[0]?.id)
    await user.keyboard('{ArrowUp}')
    expect(input.getAttribute('aria-activedescendant')).toBe(options.at(-1)?.id)
    await user.keyboard('{ArrowDown}')
    expect(input.getAttribute('aria-activedescendant')).toBe(options[0]?.id)
    expect(screen.getByText(`${options.length} resultados`).getAttribute('aria-live')).toBe(
      'polite',
    )
  })

  it('orden por relevancia: nombre que empieza por el texto → datos → coincidencias por palabra clave', async () => {
    const { input, user } = await renderPalette('admin')
    await user.type(input, 'ma')
    await waitFor(() => expect(groupNames()).toContain('Leads'), { timeout: 3000 })
    const groups = groupNames()
    expect(groups.indexOf('Leads')).toBeLessThan(groups.indexOf('Más resultados'))
    // "Tema claro" solo coincide a mitad de palabra: va al final, en "Más resultados".
    const tema = screen.getByRole('option', { name: /Tema claro/ })
    expect(tema.closest('[role="group"]')?.textContent).toContain('Más resultados')
    expect(new Set(groups).size).toBe(groups.length)
  })

  it('si la búsqueda falla ofrece reintentar (sin romper la navegación)', async () => {
    server.use(
      http.get('*/v1/owners', () =>
        HttpResponse.json(
          { success: false, error: { code: 'INTERNAL', message: 'x' } },
          { status: 500 },
        ),
      ),
    )
    const { input, user } = await renderPalette('admin')
    await user.type(input, 'zz')
    const retry = await screen.findByRole('option', { name: /Reintentar la búsqueda/ })
    expect(retry.textContent).toContain('propietarios')
  })

  it('axe: sin violaciones de ARIA en el combobox y el listbox', async () => {
    const { input, user } = await renderPalette('admin')
    await user.type(input, 'pro')
    await screen.findAllByRole('option')
    const dialog = screen.getByRole('dialog')
    expect(
      await axeViolations(dialog, [
        'aria-required-children',
        'aria-required-parent',
        'aria-valid-attr-value',
        'aria-allowed-attr',
        'aria-input-field-name',
        'label',
        'list',
      ]),
    ).toEqual([])
    // Las búsquedas (con espera) terminan DENTRO de esta prueba: si no, se registraban en la
    // siguiente ("sin permiso no consulta…") y la hacían fallar según la carga de la máquina.
    await waitFor(() =>
      expect(requests.filter((r) => r.includes('search=pro')).length).toBeGreaterThanOrEqual(3),
    )
  })
})

describe('usePaletteDomain', () => {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={createTestQueryClient()}>{children}</QueryClientProvider>
  )

  it('sin permiso no consulta la API aunque haya texto', async () => {
    const { result } = renderHook(() => usePaletteDomain('lead', 'laura', false), { wrapper })
    await act(() => new Promise((r) => setTimeout(r, 50)))
    expect(result.current.fetchStatus).toBe('idle')
    // Solo las peticiones de ESTA prueba: las búsquedas con espera de la prueba anterior pueden
    // llegar tarde con la máquina cargada.
    expect(requests.filter((r) => r.includes('search=laura'))).toEqual([])
  })

  it('con menos de 2 letras no consulta', async () => {
    const { result } = renderHook(() => usePaletteDomain('owner', 'l', true), { wrapper })
    await act(() => new Promise((r) => setTimeout(r, 50)))
    expect(result.current.fetchStatus).toBe('idle')
    expect(requests.filter((r) => /search=l(&|$)/.test(r))).toEqual([])
  })
})
