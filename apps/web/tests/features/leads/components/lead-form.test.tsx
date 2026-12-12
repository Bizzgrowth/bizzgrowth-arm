import { leadDetailSchema } from '@inmobiliaria/contracts'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api-client'
import { LeadForm } from '../../../../src/features/leads/components/lead-form'
import { changedFields, leadToForm } from '../../../../src/features/leads/form-schema'
import { renderWithRouter } from '../../../support/utils'

beforeEach(() => {
  // Equipo vacío para el selector de asesor.
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve(
        Response.json({
          success: true,
          data: { items: [], total: 0, page: 1, pageSize: 100, totalPages: 0 },
        }),
      ),
    ),
  )
})

const phoneInput = () => screen.getByPlaceholderText('300 123 4567')
const authorization = () =>
  screen.getByRole('checkbox', { name: /Tengo la autorización del titular/ })

describe('LeadForm', () => {
  it('rechaza un teléfono inválido y no envía', async () => {
    const onSubmit = vi.fn(() => Promise.resolve())
    await renderWithRouter(<LeadForm cancelTo={{ to: '/leads' }} onSubmit={onSubmit} />)
    await userEvent.type(phoneInput(), '12345')
    await userEvent.click(screen.getByRole('button', { name: 'Crear lead' }))
    expect(await screen.findByText(/Número de teléfono inválido/)).toBeTruthy()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('valida que el presupuesto mínimo no supere al máximo', async () => {
    const onSubmit = vi.fn(() => Promise.resolve())
    await renderWithRouter(<LeadForm cancelTo={{ to: '/leads' }} onSubmit={onSubmit} />)
    await userEvent.type(phoneInput(), '3001234567')
    const [min, max] = screen.getAllByPlaceholderText('0')
    if (!min || !max) throw new Error('faltan campos de presupuesto')
    await userEvent.type(min, '5000000')
    await userEvent.type(max, '1000000')
    expect((min as HTMLInputElement).value).toBe('5.000.000')
    await userEvent.click(screen.getByRole('button', { name: 'Crear lead' }))
    expect(await screen.findByText('El presupuesto mínimo no puede superar al máximo')).toBeTruthy()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('envía E.164 y marca el teléfono si la API responde 409', async () => {
    const onSubmit = vi.fn(() =>
      Promise.reject(new ApiError(409, 'CONFLICT', 'Ya existe un lead con ese teléfono')),
    )
    await renderWithRouter(<LeadForm cancelTo={{ to: '/leads' }} onSubmit={onSubmit} />)
    await userEvent.type(phoneInput(), '3001234567')
    await userEvent.type(screen.getByPlaceholderText('Ej. Daniela Cárdenas'), 'Ana')
    await userEvent.click(authorization())
    await userEvent.click(screen.getByRole('button', { name: 'Crear lead' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        phone: '+573001234567',
        name: 'Ana',
        status: 'new',
        dataAuthorization: true,
      }),
    )
    expect(await screen.findByText('Ya existe un lead con ese teléfono')).toBeTruthy()
  })

  it('al crear exige la autorización del titular (no viene marcada)', async () => {
    const onSubmit = vi.fn(() => Promise.resolve())
    await renderWithRouter(<LeadForm cancelTo={{ to: '/leads' }} onSubmit={onSubmit} />)
    expect(authorization().getAttribute('aria-checked')).toBe('false')
    await userEvent.type(phoneInput(), '3001234567')
    await userEvent.click(screen.getByRole('button', { name: 'Crear lead' }))
    expect(
      await screen.findByText(
        'Confirma que tienes la autorización del titular para tratar sus datos',
      ),
    ).toBeTruthy()
    expect(authorization().getAttribute('aria-invalid')).toBe('true')
    expect(onSubmit).not.toHaveBeenCalled()
    await userEvent.click(authorization())
    await userEvent.click(screen.getByRole('button', { name: 'Crear lead' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
  })

  it('al editar no se vuelve a pedir la casilla', async () => {
    const lead = leadDetailSchema.parse({
      id: '0b8a8a4e-0000-4000-8000-0000000000cc',
      tenantId: '0b8a8a4e-0000-4000-8000-0000000000dd',
      phone: '+573001234567',
      name: 'Ana',
      email: null,
      status: 'new',
      score: 10,
      preferences: {},
      assignedTo: null,
      source: 'manual',
      tags: [],
      notes: null,
      lastContactAt: null,
      conversationSummary: null,
      createdAt: '2026-11-01T10:00:00.000Z',
      updatedAt: '2026-11-01T10:00:00.000Z',
      assignedUser: null,
      botPaused: false,
      hasCriticalEscalation: false,
      computedScore: {
        value: 10,
        label: 'Bajo',
        parts: { stage: 5, propertyViews: 0, appointments: 0, profile: 5, recency: 0 },
      },
      counts: { conversations: 0, appointments: 0, propertyViews: 0, openEscalations: 0 },
    })
    const onSubmit = vi.fn(() => Promise.resolve())
    await renderWithRouter(<LeadForm lead={lead} cancelTo={{ to: '/leads' }} onSubmit={onSubmit} />)
    expect(screen.queryByRole('checkbox', { name: /autorización del titular/ })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
  })

  it('número oculto por WhatsApp → se guarda sin teléfono y el asesor puede escribirlo', async () => {
    const lead = leadDetailSchema.parse({
      ...EDIT_BASE,
      phone: null,
      phoneHidden: true,
      channel: 'whatsapp',
    })
    // Teléfono vacío = no se cambia (la API no permite borrarlo).
    expect(changedFields(lead, { ...leadToForm(lead), phone: '' } as never)).not.toHaveProperty(
      'phone',
    )
    const onSubmit = vi.fn(() => Promise.resolve())
    await renderWithRouter(<LeadForm lead={lead} cancelTo={{ to: '/leads' }} onSubmit={onSubmit} />)
    expect(screen.getByText(/WhatsApp oculta el número de este cliente/)).toBeTruthy()
    expect(screen.getByText('Teléfono (opcional)')).toBeTruthy()
    // Sin número: guarda igual (antes el teléfono vacío bloqueaba cualquier cambio).
    await userEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    // Con el número que consiguió por otra vía: viaja en E.164.
    await userEvent.type(phoneInput(), '3001234567')
    await userEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2))
    expect(onSubmit).toHaveBeenLastCalledWith(expect.objectContaining({ phone: '+573001234567' }))
  })
})

const EDIT_BASE = {
  id: '0b8a8a4e-0000-4000-8000-0000000000ce',
  tenantId: '0b8a8a4e-0000-4000-8000-0000000000dd',
  name: 'Carolina',
  email: null,
  status: 'new',
  score: 10,
  preferences: {},
  assignedTo: null,
  source: 'whatsapp',
  tags: [],
  notes: null,
  lastContactAt: null,
  conversationSummary: null,
  createdAt: '2026-11-01T10:00:00.000Z',
  updatedAt: '2026-11-01T10:00:00.000Z',
  assignedUser: null,
  botPaused: false,
  hasCriticalEscalation: false,
  computedScore: {
    value: 10,
    label: 'Bajo',
    parts: { stage: 5, propertyViews: 0, appointments: 0, profile: 5, recency: 0 },
  },
  counts: { conversations: 0, appointments: 0, propertyViews: 0, openEscalations: 0 },
}
