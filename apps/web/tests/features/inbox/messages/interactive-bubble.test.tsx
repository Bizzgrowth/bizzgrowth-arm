import type { Message } from '@inmobiliaria/contracts'
import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ChoiceTag, MenuChips } from '../../../../src/features/inbox/messages/interactive-bubble'

/* La Bandeja muestra el menú enviado (chips) y la elección del cliente («Eligió: …»). */

const msg = (over: Partial<Message>): Message => ({
  id: '00000000-0000-4000-8000-000000000001',
  conversationId: '00000000-0000-4000-8000-000000000002',
  role: 'assistant',
  content: '¿Qué te gustaría hacer?',
  whatsappMessageId: null,
  tokensUsed: 0,
  createdAt: '2026-12-05T12:00:00.000Z',
  ...over,
})

describe('burbuja con opciones', () => {
  it('botones de la API oficial: chips con la marca «Botones»', () => {
    render(
      <MenuChips
        mine
        msg={msg({
          menu: {
            kind: 'buttons',
            options: [
              { id: 'menu:schedule_visit', title: 'Agendar visita' },
              { id: 'menu:more_photos', title: 'Ver más fotos' },
            ],
          },
        })}
      />,
    )
    const list = screen.getByRole('list', { name: 'Opciones ofrecidas' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(2)
    expect(screen.getByText('Ver más fotos')).toBeTruthy()
    expect(screen.getByText('Botones')).toBeTruthy()
  })

  it('menú numerado por QR: chips con su número', () => {
    render(
      <MenuChips
        mine
        msg={msg({
          menu: {
            kind: 'numbered',
            options: [
              { id: 'a', title: 'Agendar visita' },
              { id: 'b', title: 'Hablar con un asesor' },
            ],
          },
        })}
      />,
    )
    expect(screen.getByText('Menú numerado')).toBeTruthy()
    expect(screen.getByText('2.')).toBeTruthy()
  })

  it('lista: muestra el botón que la abre', () => {
    render(
      <MenuChips
        mine
        msg={msg({
          menu: {
            kind: 'list',
            button: 'Ver opciones',
            options: Array.from({ length: 4 }, (_, i) => ({ id: `o${i}`, title: `Apto ${i}` })),
          },
        })}
      />,
    )
    expect(screen.getByText(/Lista · Ver opciones/)).toBeTruthy()
  })

  it('sin menú no pinta nada', () => {
    const { container } = render(<MenuChips mine={false} msg={msg({})} />)
    expect(container.innerHTML).toBe('')
  })

  it('la elección del cliente se lee «Eligió: …» con cómo eligió', () => {
    render(
      <ChoiceTag
        mine={false}
        msg={msg({
          role: 'user',
          content: 'Sáb 13 dic · 11:30 a. m.',
          choice: {
            optionId: 'menu:slot:x',
            title: 'Sáb 13 dic · 11:30 a. m.',
            via: 'number',
            raw: 'la 2',
          },
        })}
      />,
    )
    const tag = screen.getByTestId('menu-choice')
    expect(tag.textContent).toBe('Eligió: Sáb 13 dic · 11:30 a. m.')
    expect(tag.getAttribute('title')).toBe('El cliente respondió con el número («la 2»)')
  })
})
