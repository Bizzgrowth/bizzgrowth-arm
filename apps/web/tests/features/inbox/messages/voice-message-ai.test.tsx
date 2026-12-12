import type { MessageMedia } from '@inmobiliaria/contracts'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { VoiceMessage } from '@/features/inbox/messages/voice-message'

/* La nota de voz del Empleado IA en la Bandeja: reproductor y su transcripción. */

const media: MessageMedia = {
  url: '/media/t1/whatsapp/out/voz.ogg',
  mime: 'audio/ogg',
  size: 20_000,
  name: null,
  width: null,
  height: null,
  durationMs: 9000,
  previewUrl: null,
  thumbUrl: null,
  posterUrl: null,
  playUrl: null,
  waveform: null,
  animated: false,
  voice: true,
  caption: null,
  transcript: 'Hola, con gusto te ayudo con la visita.',
  status: 'ready',
}

describe('Bandeja: nota de voz del Empleado IA', () => {
  it('muestra la transcripción junto al reproductor', async () => {
    render(<VoiceMessage media={media} mine />)
    expect(await screen.findByText(/con gusto te ayudo con la visita/)).toBeTruthy()
    expect(screen.getByText('Transcripción')).toBeTruthy()
  })

  it('con el audio vencido muestra la transcripción y «el audio ya no está disponible»', () => {
    render(<VoiceMessage media={{ ...media, url: '', expired: true }} mine={false} />)
    expect(screen.getByText(/El audio ya no está disponible/)).toBeTruthy()
    expect(screen.getByText(/con gusto te ayudo con la visita/)).toBeTruthy()
    expect(document.querySelector('audio')).toBeNull()
  })
})
