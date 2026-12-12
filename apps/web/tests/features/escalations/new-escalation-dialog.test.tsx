import type { EscalationCreateResult } from '@inmobiliaria/contracts'
import { escalationDetailSchema } from '@inmobiliaria/contracts'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/lib/api-client'
import { properties } from '@/mocks/handlers/crm-seed'
import { escalationsHandlers } from '@/mocks/handlers/escalations'
import { leadHandlers } from '@/mocks/handlers/leads'
import { propertyHandlers } from '@/mocks/handlers/properties'
import { NewEscalationDialog } from '../../../src/features/escalations/components/new-escalation-dialog'
import { renderWithSession } from '../settings/test-helpers'

// Los mocks de escalaciones incluyen el flujo SSE de MSW, que exige `EventSource` (no está en
// happy-dom); este test no lo usa.
vi.hoisted(() => {
  if (typeof globalThis.EventSource === 'undefined') {
    Object.assign(globalThis, { EventSource: class {} })
  }
})

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  }),
}))

const server = setupServer(...propertyHandlers, ...leadHandlers, ...escalationsHandlers)
const requests: { method: string; path: string; body: unknown }[] = []
server.events.on('request:start', async ({ request }) => {
  const url = new URL(request.url)
  let body: unknown = null
  if (request.method === 'POST') {
    const type = request.headers.get('content-type') ?? ''
    body = type.includes('json') ? await request.clone().json() : await request.clone().formData()
  }
  requests.push({ method: request.method, path: url.pathname.replace(/^\/api/, ''), body })
})
beforeAll(() => server.listen())
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

const PNG = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  ),
  (c) => c.charCodeAt(0),
)

beforeEach(() => {
  requests.length = 0
  URL.createObjectURL = () => 'blob:vista-previa'
  URL.revokeObjectURL = () => {}
})

function setup() {
  const onCreated = vi.fn<(e: EscalationCreateResult) => void>()
  renderWithSession(<NewEscalationDialog open onOpenChange={() => {}} onCreated={onCreated} />)
  return { onCreated }
}

describe('E-1: nueva escalación con fotos desde el panel', () => {
  it('todos los selectores tienen nombre accesible (su etiqueta) y el error los describe', async () => {
    const user = userEvent.setup()
    setup()
    const dialog = await screen.findByRole('dialog')
    for (const name of ['Inmueble', 'Lead (opcional)', 'Categoría', 'Prioridad']) {
      expect(within(dialog).getByRole('combobox', { name }), name).toBeTruthy()
    }
    expect(within(dialog).getByRole('textbox', { name: '¿Qué pasó?' })).toBeTruthy()
    expect(within(dialog).getByRole('textbox', { name: 'Detalle (opcional)' })).toBeTruthy()
    expect(within(dialog).getByRole('textbox', { name: 'Quién reporta (opcional)' })).toBeTruthy()

    await user.click(within(dialog).getByRole('button', { name: 'Crear escalación' }))
    await within(dialog).findByText('Indica el inmueble o el lead relacionado')
    const property = within(dialog).getByRole('combobox', { name: 'Inmueble' })
    expect(property.getAttribute('aria-invalid')).toBe('true')
    expect(
      document.getElementById(property.getAttribute('aria-describedby') ?? '')?.textContent,
    ).toBe('Indica el inmueble o el lead relacionado')
    // Con un inmueble elegido (aparece "Quitar selección") el nombre sigue siendo la etiqueta.
    const target = properties[0]
    if (!target) throw new Error('seed sin propiedades')
    await user.click(property)
    await user.click(await screen.findByRole('option', { name: new RegExp(target.title) }))
    expect(within(dialog).getByRole('combobox', { name: 'Inmueble' })).toBeTruthy()
  })

  it('pide inmueble o lead y una descripción antes de enviar', async () => {
    setup()
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Crear escalación' }))
    expect(await within(dialog).findByText('Indica el inmueble o el lead relacionado')).toBeTruthy()
    expect(within(dialog).getByText('Describe el problema (mínimo 5 caracteres)')).toBeTruthy()
    expect(requests.some((r) => r.method === 'POST')).toBe(false)
  })

  it('crea la escalación y sube las fotos elegidas como adjuntos', async () => {
    const user = userEvent.setup()
    const { onCreated } = setup()
    const target = properties[0]
    if (!target) throw new Error('seed sin propiedades')
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByText('Selecciona el inmueble'))
    await user.click(await screen.findByRole('option', { name: new RegExp(target.title) }))
    await user.type(within(dialog).getByLabelText('¿Qué pasó?'), 'Fuga de agua en el baño')
    const input = dialog.querySelector('input[type="file"]') as HTMLInputElement
    await user.upload(input, [
      new File([PNG], 'fuga-1.png', { type: 'image/png' }),
      new File([PNG], 'fuga-2.png', { type: 'image/png' }),
    ])
    const list = within(dialog).getByRole('list', { name: 'Archivos para adjuntar' })
    expect(list.children).toHaveLength(2)
    await user.click(within(dialog).getByRole('button', { name: 'Quitar fuga-2.png' }))
    expect(list.children).toHaveLength(1)
    await user.click(within(dialog).getByRole('button', { name: 'Crear y subir 1 archivo' }))

    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1), { timeout: 5000 })
    const create = requests.find((r) => r.method === 'POST' && r.path === '/v1/escalations')
    expect(create?.body).toMatchObject({
      propertyId: target.id,
      leadId: null,
      priority: 'normal',
      reason: 'Fuga de agua en el baño',
      reasonDetail: null,
    })
    const created = onCreated.mock.calls[0]?.[0]
    const uploads = requests.filter(
      (r) => r.method === 'POST' && r.path === `/v1/escalations/${created?.id}/attachments`,
    )
    expect(uploads).toHaveLength(1)
    const sent = uploads[0]?.body as FormData
    expect((sent.get('file') as File).name).toBe('fuga-1.png')
    const detail = await api.get(`/v1/escalations/${created?.id}`, {
      schema: escalationDetailSchema,
    })
    expect(detail.attachments).toHaveLength(1)
    expect(detail.attachments[0]?.mimeType).toBe('image/png')
  })
})
