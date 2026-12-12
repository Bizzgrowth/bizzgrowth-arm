import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { CopilotVoiceCalls } from '@/features/copilot/voice-calls'
import { CopilotCallCard } from '@/features/inbox/copilot/copilot-call-card'
import { copilotVoiceHandlers } from '@/mocks/handlers/copilot-voice'
import { renderWithRouter } from '../../support/utils'

/*
 * Configuración › Copiloto del equipo › «Llamadas de voz»: estado y paso a paso de lo que
 * falta, datos con el mismo esquema de la API (el secreto post-llamada solo se escribe), «Probar»,
 * la cabecera secreta que se ve una vez, el PIN personal (generado o escrito, sin PIN obvios) y la
 * tarjeta de la llamada en la Bandeja › Copiloto.
 */

const puts: Record<string, unknown>[] = []
const server = setupServer(
  http.put('*/v1/tenant/copilot/voice', async ({ request }) => {
    puts.push((await request.json()) as Record<string, unknown>)
    return undefined
  }),
  ...copilotVoiceHandlers,
)
beforeAll(() => server.listen())
afterAll(() => server.close())

describe('Llamadas de voz', () => {
  it('estado, cómo funciona y el paso a paso de lo que falta', async () => {
    await renderWithRouter(<CopilotVoiceCalls />)
    await screen.findByText('Para encenderla')
    expect(screen.getByText('Falta conectar')).toBeTruthy()
    expect(screen.getByText(/llama al número del copiloto/)).toBeTruthy()
    expect(screen.getByText('5 de 7 listos')).toBeTruthy()
    expect(screen.getByText(/Número de WhatsApp en la API oficial/)).toBeTruthy()
    expect(screen.getByText(/Genera el secreto aquí abajo/)).toBeTruthy()
    expect(screen.queryByText(/La línea actual por QR no puede contestar/)).toBeNull()
    expect(screen.getByText('Herramientas conectadas a la plataforma')).toBeTruthy()
    expect(
      screen.getByRole('switch', { name: /Llamadas de voz/ }).getAttribute('aria-checked'),
    ).toBe('true')
    expect(screen.getByText('47')).toBeTruthy()
  })

  it('valida en vivo, guarda solo lo cambiado y el secreto post-llamada se escribe', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<CopilotVoiceCalls />)
    const agent = await screen.findByRole('textbox', { name: 'ID del agente de ElevenLabs' })
    expect(screen.getByRole('button', { name: 'Guardar' })).toHaveProperty('disabled', true)
    await user.clear(agent)
    await user.type(agent, 'con espacio')
    expect(await screen.findByText(/no es válido/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Guardar' })).toHaveProperty('disabled', true)
    expect(screen.getByRole('button', { name: 'Probar' })).toHaveProperty('disabled', true)
    await user.clear(agent)
    await user.type(agent, 'agent_nuevo123')
    await user.type(screen.getByLabelText('Secreto del aviso al colgar'), 'wsec_secreto_nuevo')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() =>
      expect(puts.at(-1)).toMatchObject({
        agentId: 'agent_nuevo123',
        postCallSecret: 'wsec_secreto_nuevo',
      }),
    )
  })

  it('«Probar» muestra el resultado; la cabecera secreta se ve una vez', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<CopilotVoiceCalls />)
    await user.click(await screen.findByRole('button', { name: 'Probar' }))
    expect(await screen.findByText('Conectado al agente «Copiloto ARM».')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: /^Generar/ }))
    expect(await screen.findByText('Cópiala ahora: no se vuelve a mostrar.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Copiar la cabecera secreta' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Ya la guardé' }))
    expect(screen.queryByText('Cópiala ahora: no se vuelve a mostrar.')).toBeNull()
  })

  it('PIN: obvio no; generado al azar se muestra una vez', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<CopilotVoiceCalls />)
    const pins = await screen.findByRole('region', { name: 'Quién puede llamar' })
    const andres = within(pins).getByText('Andrés Pérez').closest('li') as HTMLElement
    expect(within(andres).getByText('Sin PIN')).toBeTruthy()
    await user.click(within(andres).getByRole('button', { name: 'Crear PIN' }))
    await user.type(within(andres).getByRole('textbox', { name: /PIN de Andrés/ }), '1234')
    expect(within(andres).getByText(/muy fácil de adivinar/)).toBeTruthy()
    expect(within(andres).getByRole('button', { name: 'Guardar este' })).toHaveProperty(
      'disabled',
      true,
    )
    await user.click(within(andres).getByRole('button', { name: 'Generar al azar' }))
    expect(await within(andres).findByText(/no se vuelve a mostrar/)).toBeTruthy()
    expect(within(andres).getByText(/^\d{6}$/)).toBeTruthy()
    const carolina = within(pins).getByText('Carolina Pérez').closest('li') as HTMLElement
    expect(within(carolina).getByText('No puede llamar')).toBeTruthy()
    expect(within(carolina).queryByRole('button', { name: 'Crear PIN' })).toBeNull()
  })

  it('la API caída: mensaje claro', async () => {
    server.use(
      http.get('*/v1/tenant/copilot/voice', () =>
        HttpResponse.json(
          { success: false, error: { code: 'INTERNAL', message: 'No se pudo cargar' } },
          { status: 500 },
        ),
      ),
    )
    await renderWithRouter(<CopilotVoiceCalls />)
    expect(await screen.findByText(/No se pudo cargar/)).toBeTruthy()
    server.resetHandlers()
  })
})

describe('tarjeta de la llamada en la Bandeja › Copiloto', () => {
  const base = {
    type: 'call' as const,
    id: '6f1c2a5e-0d9b-4f8e-9a51-2c3d4e5f6a7b',
    at: '2026-12-06T15:00:00.000Z',
    author: null,
  }

  it('atendida: duración, PIN, pedidos, resumen y transcripción plegada', async () => {
    const user = userEvent.setup()
    await renderWithRouter(
      <CopilotCallCard
        c={{
          ...base,
          call: {
            status: 'ended',
            reason: null,
            startedAt: base.at,
            endedAt: '2026-12-06T15:03:20.000Z',
            durationSecs: 200,
            pinVerified: true,
            requests: 2,
            transcript: [
              { role: 'person', text: 'mi pin es ••••' },
              { role: 'copilot', text: 'Listo. ¿Qué necesitas?' },
            ],
            summarySent: true,
          },
        }}
      />,
    )
    expect(screen.getByText('Llamada de WhatsApp')).toBeTruthy()
    expect(screen.getByText('3 min 20 s')).toBeTruthy()
    expect(screen.getByText('PIN verificado')).toBeTruthy()
    expect(screen.getByText('2 pedidos')).toBeTruthy()
    expect(screen.getByText('resumen enviado por WhatsApp')).toBeTruthy()
    await user.click(screen.getByText('Transcripción (2)'))
    expect(screen.getByText('mi pin es ••••')).toBeTruthy()
  })

  it('no atendida: el motivo', async () => {
    await renderWithRouter(
      <CopilotCallCard
        c={{
          ...base,
          call: {
            status: 'rejected',
            reason: 'pin_failed',
            startedAt: base.at,
            endedAt: base.at,
            durationSecs: 25,
            pinVerified: false,
            requests: 0,
            transcript: null,
            summarySent: false,
          },
        }}
      />,
    )
    expect(screen.getByText('Llamada no atendida')).toBeTruthy()
    expect(screen.getByText(/PIN incorrecto 3 veces/)).toBeTruthy()
  })
})
