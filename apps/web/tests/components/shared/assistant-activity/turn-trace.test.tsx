import type { AssistantTrace } from '@inmobiliaria/contracts'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import {
  AssistantActivityBubble,
  AssistantActivityLabel,
} from '../../../../src/components/shared/assistant-activity/activity-label'
import { formatThinkingTime } from '../../../../src/components/shared/assistant-activity/steps'
import {
  closeAllTraces,
  TurnTrace,
} from '../../../../src/components/shared/assistant-activity/turn-trace'

/*
 * Indicador en vivo y traza plegable del Empleado IA (mismos componentes en la Bandeja y
 * en el chat de prueba): cerrada por defecto, se abre y se pliega con teclado/clic y
 * `aria-expanded`; el razonamiento largo se recorta con «Ver más»; sin respuesta, el porqué.
 */

const trace = (o: Partial<AssistantTrace> = {}): AssistantTrace => ({
  id: '0b8a8a4e-0000-4000-8000-000000000001',
  outcome: 'replied',
  reason: null,
  durationMs: 6200,
  steps: [
    {
      tool: 'buscar_propiedades',
      step: 'search_properties',
      ok: true,
      ms: 1840,
      summary: 'zona: Laureles · 3 resultados',
    },
    { tool: 'solicitar_cita', step: 'book_appointment', ok: false, ms: 0, summary: '' },
    { tool: 'herramienta_nueva', step: null, ok: true, ms: 120, summary: '' },
  ],
  reasoning: `${'Pienso en el presupuesto del cliente. '.repeat(30)}FINAL`,
  createdAt: '2026-11-29T10:00:00.000Z',
  ...o,
})

afterEach(() => closeAllTraces())

describe('TurnTrace', () => {
  it('el turno al devolverle el control lo dice, cerrado y abierto', () => {
    const { unmount } = render(<TurnTrace trace={trace({ trigger: 'resume', steps: [] })} />)
    const btn = screen.getByRole('button', { name: /Al retomar el chat · pensó 6 s/ })
    fireEvent.click(btn)
    expect(screen.getByText(/Turno al devolverle el control/)).toBeTruthy()
    unmount()
    render(<TurnTrace trace={trace({ trigger: 'resume', outcome: 'no_reply', steps: [] })} />)
    expect(
      screen.getByRole('button', { name: /Al retomar el chat · Decidió no responder/ }),
    ).toBeTruthy()
  })

  it('cerrada por defecto: «Pensó 6 s · 3 pasos»; se abre, recorta el razonamiento y se pliega', () => {
    render(<TurnTrace trace={trace()} />)
    const button = screen.getByRole('button', { name: /Pensó 6 s · 3 pasos/ })
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('Buscó propiedades')).toBeNull()

    fireEvent.click(button)
    expect(button.getAttribute('aria-expanded')).toBe('true')
    const panel = document.getElementById(button.getAttribute('aria-controls') ?? '')
    expect(panel).toBeTruthy()
    expect(screen.getByText('Buscó propiedades')).toBeTruthy()
    expect(screen.getByText('zona: Laureles · 3 resultados')).toBeTruthy()
    expect(screen.getByText('2 s')).toBeTruthy()
    expect(screen.getByText('Agendó la cita')).toBeTruthy()
    expect(screen.getByLabelText('Falló')).toBeTruthy()
    expect(screen.getByText('Herramienta nueva')).toBeTruthy()
    // Razonamiento recortado (nunca un muro de texto) con «Ver más» / «Ver menos».
    expect(screen.queryByText(/FINAL/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Ver más' }))
    expect(screen.getByText(/FINAL/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Ver menos' }))
    expect(screen.queryByText(/FINAL/)).toBeNull()
    expect(screen.getByText('Solo lo ve el equipo: no se envió al cliente.')).toBeTruthy()

    fireEvent.click(button)
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('Buscó propiedades')).toBeNull()
  })

  it('sin respuesta: «Decidió no responder» y el porqué al abrir', () => {
    render(
      <TurnTrace
        trace={trace({
          outcome: 'no_reply',
          reason: 'Decidió no responder y pausó la conversación para que la atienda una persona.',
          steps: [],
          reasoning: null,
        })}
        align="start"
      />,
    )
    const button = screen.getByRole('button', { name: /Decidió no responder/ })
    fireEvent.click(button)
    expect(screen.getByText(/pausó la conversación para que la atienda una persona/)).toBeTruthy()
  })

  it('decidió que no hacía falta responder: el motivo, sin pausa y sin «Respondió…»', () => {
    render(
      <TurnTrace
        trace={trace({
          outcome: 'no_reply',
          reason:
            'Motivo: Agradeció y se despidió; nada pendiente. El chat sigue activo: si el cliente vuelve a escribir, responde normal.',
          steps: [],
          reasoning: 'El cliente cerró con un gracias y no preguntó nada.',
        })}
        align="start"
      />,
    )
    const button = screen.getByRole('button', { name: /^Decidió no responder$/ })
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText(/Agradeció y se despidió/)).toBeNull()
    fireEvent.click(button)
    expect(button.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText(/Motivo: Agradeció y se despidió; nada pendiente/)).toBeTruthy()
    expect(screen.getByText(/El chat sigue activo/)).toBeTruthy()
    expect(screen.getByText(/no preguntó nada/)).toBeTruthy()
    expect(screen.queryByText('Respondió sin usar herramientas.')).toBeNull()
    expect(screen.queryByText(/pausó/)).toBeNull()
  })

  it('sin pasos ni razonamiento: lo dice en vez de un panel vacío', () => {
    render(<TurnTrace trace={trace({ steps: [], reasoning: null, durationMs: 900 })} />)
    fireEvent.click(screen.getByRole('button', { name: /Pensó 0,9 s/ }))
    expect(screen.getByText('Respondió sin usar herramientas.')).toBeTruthy()
  })
})

describe('indicador en vivo', () => {
  it('pensando, con el paso y escribiendo', () => {
    const { rerender } = render(<AssistantActivityBubble activity={{ state: 'thinking' }} />)
    expect(screen.getByRole('status').textContent).toContain('Empleado IA está pensando')
    rerender(<AssistantActivityBubble activity={{ state: 'thinking', step: 'check_agenda' }} />)
    expect(screen.getByRole('status').textContent).toContain('está revisando la agenda')
    rerender(<AssistantActivityLabel activity={{ state: 'composing' }} />)
    expect(screen.getByText('Empleado IA está escribiendo')).toBeTruthy()
  })

  it('formato del tiempo', () => {
    expect(formatThinkingTime(900)).toBe('0,9 s')
    expect(formatThinkingTime(6200)).toBe('6 s')
    expect(formatThinkingTime(75_000)).toBe('1 min 15 s')
    expect(formatThinkingTime(120_000)).toBe('2 min')
  })
})
