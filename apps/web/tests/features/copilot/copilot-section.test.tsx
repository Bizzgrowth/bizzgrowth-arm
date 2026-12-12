import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { TargetsManager } from '@/features/ai-alerts/targets-manager'
import { CopilotSection } from '@/features/copilot/copilot-section'
import { copilotConfigMock, copilotHandlers } from '@/mocks/handlers/copilot'
import { platformAiHandlers } from '@/mocks/handlers/platform-ai'
import { renderWithRouter } from '../../support/utils'

/*
 * Configuración › Notificaciones: el tema «Copiloto del equipo» solo en GRUPOS de
 * «Avisos al equipo» (DÓNDE) y la sección «Copiloto del equipo» (QUIÉN): interruptor general,
 * «Cómo se usa», cada persona con «WhatsApp: Conectado / Falta conectar» y su código,
 * «Usuario del equipo», nivel e interruptor propio (optimista, vuelve atrás si la API falla),
 * «Desconectar WhatsApp» y «Autorizar» a quien escribió sin creerle el nombre de WhatsApp.
 */

const server = setupServer(...copilotHandlers, ...platformAiHandlers)
beforeAll(() => server.listen())
afterAll(() => server.close())

/** Fila de una persona (por su interruptor, que lleva su nombre). */
const rowOf = async (name: string) =>
  (await screen.findByRole('switch', { name: new RegExp(`Copiloto para ${name}`) })).closest(
    'li',
  ) as HTMLElement

describe('tema «Copiloto del equipo» en Avisos al equipo', () => {
  it('se ofrece sin marcar SOLO para grupos (no en celulares ni correos)', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<TargetsManager scope="tenant" />)
    await screen.findByText('Asesores')
    await user.click(screen.getByRole('button', { name: 'Agregar destino' }))
    const picker = () => screen.getByRole('group', { name: 'Qué avisos recibe' })
    // Por defecto (correo o celular) no aparece.
    expect(within(picker()).queryByRole('checkbox', { name: /Copiloto del equipo/ })).toBeNull()
    const kind = screen.getAllByRole('combobox')[0] as HTMLElement
    await user.click(kind)
    await user.click(await screen.findByRole('option', { name: /Grupo/ }))
    const copilot = within(picker()).getByRole('checkbox', { name: /Copiloto del equipo/ })
    expect(copilot.getAttribute('aria-checked')).toBe('false')
    expect(within(picker()).getByText(/solo personas autorizadas/)).toBeTruthy()
  })
})

describe('sección «Copiloto del equipo»', () => {
  it('cada fila se entiende de un vistazo: WhatsApp, usuario del equipo, nivel e interruptor', async () => {
    await renderWithRouter(<CopilotSection />)
    expect(await screen.findByText('Copiloto del equipo')).toBeTruthy()
    expect(await screen.findByRole('region', { name: 'Cómo se usa' })).toBeTruthy()
    expect(screen.getByText('Confirma con SÍ')).toBeTruthy()
    const laura = await rowOf('Laura Gómez')
    expect(within(laura).getByText('Conectado')).toBeTruthy()
    expect(within(laura).getByText('Consultar y hacer cambios')).toBeTruthy()
    expect(within(laura).getByText('Usuario del equipo:')).toBeTruthy()
    expect(within(laura).getByText('+57 300 ••• 0001', { exact: false })).toBeTruthy()
    expect(within(laura).queryByText('3001110001', { exact: false })).toBeNull()
    expect(within(laura).getByRole('switch', { name: /Copiloto para Laura Gómez/ })).toBeTruthy()
    const practicante = await rowOf('Practicante')
    const sw = within(practicante).getByRole('switch', { name: /Copiloto para Practicante/ })
    expect(sw.getAttribute('aria-checked')).toBe('false')
    expect(within(practicante).getByText('Apagado')).toBeTruthy()
    // Ya no está escondido en «⋯ › Excluir».
    expect(within(practicante).queryByText('Excluir')).toBeNull()
  })

  it('interruptor por persona: cambia al instante y vuelve atrás si la API falla', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<CopilotSection />)
    const andres = await rowOf('Andrés Pérez')
    const sw = within(andres).getByRole('switch', { name: /Copiloto para Andrés Pérez/ })
    await user.click(sw)
    expect(await within(andres).findByText('Apagado')).toBeTruthy()
    await user.click(sw)
    expect(await within(andres).findByText('Encendido')).toBeTruthy()
    server.use(
      http.patch('*/v1/tenant/copilot/members/:id', async () => {
        await delay(300)
        return HttpResponse.json(
          { success: false, error: { code: 'INTERNAL', message: 'caída' } },
          { status: 500 },
        )
      }),
    )
    await user.click(sw)
    // Optimista: se apaga al instante…
    expect(sw.getAttribute('aria-checked')).toBe('false')
    // …y la API falló: vuelve a encendido.
    await waitFor(() => expect(sw.getAttribute('aria-checked')).toBe('true'))
    server.resetHandlers()
  })

  it('interruptor general: «Encendido / Apagado» y aviso de que no responde a nadie', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<CopilotSection />)
    const general = await screen.findByRole('switch', { name: /^Copiloto del equipo/ })
    const box = general.parentElement as HTMLElement
    await within(box).findByText('Encendido')
    await user.click(general)
    expect(await screen.findByText(/no le responde a nadie/)).toBeTruthy()
    expect(within(box).getByText('Apagado')).toBeTruthy()
    await user.click(general)
    expect(await within(box).findByText('Encendido')).toBeTruthy()
    expect(screen.queryByText(/no le responde a nadie/)).toBeNull()
  })

  it('«Conectar WhatsApp» muestra el código y la instrucción exacta', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<CopilotSection />)
    const carolina = await rowOf('Carolina Pérez')
    expect(within(carolina).getByText('Falta conectar')).toBeTruthy()
    await user.click(within(carolina).getByRole('button', { name: 'Conectar WhatsApp' }))
    const panel = await within(carolina).findByRole('region', {
      name: /Código para conectar el WhatsApp de Carolina Pérez/,
    })
    const code = within(panel).getByTestId('pairing-code').textContent ?? ''
    expect(code).toMatch(/^\d{6}$/)
    expect(panel.textContent).toContain(
      `Desde el WhatsApp de Carolina Pérez, envía a la línea +57 300 000 0101 el mensaje: COPILOTO ${code}`,
    )
    expect(within(panel).getByText(/Vence en/)).toBeTruthy()
  })

  it('«Desconectar WhatsApp» la deja en «Falta conectar»', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<CopilotSection />)
    const andres = await rowOf('Andrés Pérez')
    expect(within(andres).getByText('Conectado')).toBeTruthy()
    await user.click(within(andres).getByRole('button', { name: /^Acciones de Andrés Pérez/ }))
    await user.click(await screen.findByRole('menuitem', { name: 'Desconectar WhatsApp' }))
    await user.click(await screen.findByRole('button', { name: 'Desconectar' }))
    expect(await within(andres).findByText('Falta conectar')).toBeTruthy()
  })

  it('«Autorizar» a quien escribió: no usa su nombre de WhatsApp (no verificado)', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<CopilotSection />)
    await screen.findByText(/no están autorizadas/)
    expect(screen.getByText(/nombre en WhatsApp «Cliente curioso» \(no verificado\)/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Autorizar' }))
    const name = screen.getByPlaceholderText('Laura, gerencia…') as HTMLInputElement
    expect(name.value).toBe('')
    expect(screen.getByText(/se presenta como «Cliente curioso» \(no verificado\)/)).toBeTruthy()
    await user.type(name, 'Camilo Real')
    const form = name.closest('form') as HTMLElement
    await user.click(within(form).getByRole('button', { name: 'Autorizar' }))
    const row = await rowOf('Camilo Real')
    expect(within(row).getByText('Falta conectar')).toBeTruthy()
    // Agregar a alguien del equipo (con su celular).
    await user.click(screen.getByRole('button', { name: /Laura Asesora/ }))
    expect((screen.getByPlaceholderText('Laura, gerencia…') as HTMLInputElement).value).toBe(
      'Laura Asesora',
    )
  })

  it('«Usuario del equipo»: vinculado o «Vincular usuario» (distinto de «Conectar WhatsApp»)', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<CopilotSection />)
    const carolina = await rowOf('Carolina Pérez')
    expect(within(carolina).getByText('sin vincular')).toBeTruthy()
    await user.click(within(carolina).getByRole('button', { name: 'Vincular usuario' }))
    await user.click(within(carolina).getByRole('combobox', { name: /Usuario del equipo de/ }))
    await user.click(await screen.findByRole('option', { name: 'Laura Asesora' }))
    expect(await within(carolina).findByText('Laura Asesora')).toBeTruthy()
  })

  it('avisa si no pudo identificar la línea en un grupo (la mención @ no la despertaría)', async () => {
    server.use(
      http.get('*/v1/tenant/copilot', () =>
        HttpResponse.json({
          success: true,
          data: {
            ...copilotConfigMock(),
            lineIssues: [
              {
                group: 'Equipo Horizonte',
                message:
                  'No pude identificar la línea en el grupo «Equipo Horizonte»: escribe cualquier mensaje desde el celular de la línea en ese grupo.',
                at: '2026-12-05T19:00:00.000Z',
              },
            ],
          },
        }),
      ),
    )
    await renderWithRouter(<CopilotSection />)
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain(
      'No pude identificar la línea en el grupo «Equipo Horizonte»',
    )
    server.resetHandlers()
  })
})
