import type { MessageMedia } from '@inmobiliaria/contracts'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AiUnderstood } from '../../../../src/features/inbox/messages/ai-understood'
import { VoiceMessage } from '../../../../src/features/inbox/messages/voice-message'

/*
 * Bajo el audio del cliente el equipo ve la transcripción (y bajo fotos y documentos, lo
 * que entendió el Empleado IA): completa si es corta, plegada con «Ver más» si es larga.
 */

const media = (over: Partial<MessageMedia> = {}): MessageMedia => ({
  url: '/a.ogg',
  mime: 'audio/ogg',
  size: 1200,
  name: null,
  width: null,
  height: null,
  durationMs: 4000,
  previewUrl: null,
  thumbUrl: null,
  posterUrl: null,
  playUrl: null,
  waveform: null,
  animated: false,
  voice: true,
  caption: null,
  transcript: null,
  status: 'ready',
  ...over,
})

describe('transcripción bajo la burbuja de audio', () => {
  it('una transcripción corta se ve completa, marcada como «solo equipo»', () => {
    render(<VoiceMessage media={media({ transcript: 'Hola, ¿sigue disponible?' })} mine={false} />)
    expect(screen.getByText('Transcripción')).toBeTruthy()
    expect(screen.getByText('· solo equipo')).toBeTruthy()
    expect(screen.getByText('Hola, ¿sigue disponible?')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Ver más/ })).toBeNull()
  })

  it('sin transcripción no aparece el bloque', () => {
    render(<VoiceMessage media={media()} mine={false} />)
    expect(screen.queryByText('Transcripción')).toBeNull()
  })

  it('una larga queda plegada y se abre con «Ver más»', () => {
    const long = 'Buenas tardes, estoy buscando un apartamento. '.repeat(8).trim()
    render(<AiUnderstood label="Transcripción" text={long} mine={false} />)
    const text = screen.getByText(long)
    expect(text.className).toContain('line-clamp-3')
    const more = screen.getByRole('button', { name: 'Ver más' })
    expect(more.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(more)
    expect(text.className).not.toContain('line-clamp-3')
    const less = screen.getByRole('button', { name: 'Ver menos' })
    expect(less.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(less)
    expect(text.className).toContain('line-clamp-3')
  })
})

describe('lo que no se entendió de la nota de voz', () => {
  it('los tramos dudosos se resaltan y una nota lo explica', () => {
    const text = 'Quiero visitarlo el sábado a las [¿diez?], mi cédula es [no se entiende].'
    render(<VoiceMessage media={media({ transcript: text })} mine={false} />)
    const marks = document.querySelectorAll('mark')
    expect([...marks].map((m) => m.textContent)).toEqual(['[¿diez?]', '[no se entiende]'])
    expect(marks[0]?.getAttribute('title')).toBe('No se oyó bien')
    expect(screen.getByText(/Lo resaltado no se oyó bien/)).toBeTruthy()
  })

  it('sin tramos dudosos no hay resaltado ni nota', () => {
    render(<AiUnderstood label="Transcripción" text="Hola, ¿sigue disponible?" mine={false} />)
    expect(document.querySelector('mark')).toBeNull()
    expect(screen.queryByText(/Lo resaltado no se oyó bien/)).toBeNull()
  })
})
