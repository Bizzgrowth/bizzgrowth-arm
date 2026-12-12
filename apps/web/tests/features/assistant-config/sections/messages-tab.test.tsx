import {
  type AssistantMenusConfig,
  type AssistantMenusState,
  assistantMenusConfigSchema,
  defaultAssistantMenusConfig,
} from '@inmobiliaria/contracts'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import MessagesTab from '@/features/assistant-config/sections/messages-tab'
import { renderWithRouter } from '../../../support/utils'
import { stubApi } from '../../settings/test-helpers'

/*
 * Empleado IA › Mensajes: menús de opciones por caso, formato por QR y por la API oficial,
 * validación con los límites reales de Meta, «Restaurar» por bloque y la vista previa en vivo.
 */

const state = (over: Partial<AssistantMenusState> = {}): AssistantMenusState => ({
  config: defaultAssistantMenusConfig(),
  updatedAt: null,
  ...over,
})

const block = (title: string) => {
  const heading = screen.getByRole('heading', { name: new RegExp(title) })
  const card = heading.closest('[data-slot="card"]') ?? heading.closest('section')
  if (!card) throw new Error(`Sin bloque ${title}`)
  return within(card as HTMLElement)
}

describe('Empleado IA › Mensajes', () => {
  it('muestra los casos, los formatos y la vista previa por QR con el menú numerado', async () => {
    stubApi({ 'GET /v1/assistant/menus': () => ({ body: state() }) })
    await renderWithRouter(<MessagesTab canManage />)
    expect(await screen.findByText('Después de mostrar un inmueble')).toBeTruthy()
    expect(screen.getByText('Al ofrecer horarios')).toBeTruthy()
    expect(screen.getByText('Formato por QR')).toBeTruthy()
    expect(screen.getByText('Formato por la API oficial')).toBeTruthy()
    const preview = screen.getByRole('region', { name: 'Vista previa' })
    expect(within(preview).getByText(/1️⃣ Agendar visita/)).toBeTruthy()
    expect(within(preview).getByText(/Responde con el número o escríbelo/)).toBeTruthy()
  })

  it('la vista previa por la API oficial muestra botones (≤ 3) y lista (4–10)', async () => {
    stubApi({ 'GET /v1/assistant/menus': () => ({ body: state() }) })
    await renderWithRouter(<MessagesTab canManage />)
    const preview = await screen.findByRole('region', { name: 'Vista previa' })
    await userEvent.click(within(preview).getByRole('tab', { name: 'API oficial' }))
    const buttons = await within(preview).findByTestId('meta-buttons')
    expect(within(buttons).getByText('Ver más fotos')).toBeTruthy()
    await userEvent.click(within(preview).getByRole('button', { name: 'Listado' }))
    const list = await within(preview).findByTestId('meta-list')
    await userEvent.click(within(list).getByRole('button', { name: /Ver opciones/ }))
    expect(within(list).getByText('Apartamento 201')).toBeTruthy()
  })

  it('un texto de botón de más de 20 caracteres muestra el error y no se guarda', async () => {
    const { calls } = stubApi({ 'GET /v1/assistant/menus': () => ({ body: state() }) })
    await renderWithRouter(<MessagesTab canManage />)
    await screen.findByText('Después de mostrar un inmueble')
    const input = block('Después de mostrar un inmueble').getByRole('textbox', {
      name: 'Texto de la opción 1',
    })
    fireEvent.change(input, { target: { value: 'Agendar una visita hoy' } })
    expect(await screen.findByText(/botón: máximo 20 caracteres/)).toBeTruthy()
    const bar = await screen.findByRole('region', { name: 'Guardar cambios' })
    await userEvent.click(within(bar).getByRole('button', { name: 'Guardar cambios' }))
    expect(calls.some((c) => c.method === 'PUT')).toBe(false)
  })

  it('editar y guardar envía una configuración válida; «Restaurar» vuelve al valor por defecto', async () => {
    const { calls } = stubApi({
      'GET /v1/assistant/menus': () => ({ body: state() }),
      'PUT /v1/assistant/menus': (c) => ({
        body: state({
          config: c.body as AssistantMenusConfig,
          updatedAt: '2026-12-05T12:00:00.000Z',
        }),
      }),
    })
    await renderWithRouter(<MessagesTab canManage />)
    await screen.findByText('Después de mostrar un inmueble')
    const qr = block('Formato por QR')
    await userEvent.click(qr.getByRole('radio', { name: /Con números/ }))
    const preview = screen.getByRole('region', { name: 'Vista previa' })
    expect(within(preview).getByText(/1\. Agendar visita/)).toBeTruthy()
    await userEvent.click(qr.getByRole('button', { name: /Restaurar valores por defecto/ }))
    expect(within(preview).getByText(/1️⃣ Agendar visita/)).toBeTruthy()
    await userEvent.click(qr.getByRole('radio', { name: /Todas en una línea/ }))
    const bar = await screen.findByRole('region', { name: 'Guardar cambios' })
    await userEvent.click(within(bar).getByRole('button', { name: 'Guardar cambios' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true))
    const body = calls.find((c) => c.method === 'PUT')?.body
    expect(assistantMenusConfigSchema.safeParse(body).success).toBe(true)
    expect(body).toMatchObject({ qr: { layout: 'inline', numbering: 'emoji' } })
  })

  it('agregar solo ofrece acciones que el Empleado IA sabe hacer y no repetidas', async () => {
    stubApi({ 'GET /v1/assistant/menus': () => ({ body: state() }) })
    await renderWithRouter(<MessagesTab canManage />)
    await screen.findByText('Después de mostrar un inmueble')
    const first = block('Después de mostrar un inmueble')
    await userEvent.click(first.getByRole('button', { name: /Agregar opción/ }))
    const menu = await screen.findByRole('menu')
    expect(within(menu).queryByText('Agendar una visita')).toBeNull()
    await userEvent.click(within(menu).getByText('Ver el video'))
    expect(first.getByRole('textbox', { name: 'Texto de la opción 4' })).toBeTruthy()
    expect(first.getByText(/salen como lista \(máximo 24/)).toBeTruthy()
  })

  it('sin permiso queda en solo lectura y sin barra de guardar', async () => {
    stubApi({ 'GET /v1/assistant/menus': () => ({ body: state() }) })
    await renderWithRouter(<MessagesTab canManage={false} />)
    expect((await screen.findAllByText('Solo lectura')).length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: /Restaurar valores por defecto/ })).toBeNull()
    expect(
      (
        block('Después de mostrar un inmueble').getByRole('textbox', {
          name: 'Texto de la opción 1',
        }) as HTMLInputElement
      ).disabled,
    ).toBe(true)
  })
})
