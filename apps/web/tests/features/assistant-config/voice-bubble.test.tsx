import type { AssistantTestVoice } from '@inmobiliaria/contracts'
import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { VoiceBubble } from '@/features/assistant-config/test-chat/voice-bubble'
import { renderWithRouter } from '../../support/utils'

/* La respuesta por voz en el chat de pruebas: reproductor, voz usada y transcripción. */

const voice = (over: Partial<AssistantTestVoice>): AssistantTestVoice => ({
  status: 'spoken',
  audio: 'data:audio/ogg;base64,T2dnUw==',
  mime: 'audio/ogg',
  voiceName: 'Valentina',
  transcript: 'Claro que sí, con gusto.',
  textRest: 'Cuesta $431.290.000.',
  message: 'Voz: Valentina',
  ...over,
})

describe('Chat de pruebas: respuesta por voz', () => {
  it('con audio: reproductor, nombre de la voz, transcripción y lo que va aparte por texto', async () => {
    const { container } = await renderWithRouter(<VoiceBubble voice={voice({})} />)
    expect(screen.getByText(/Nota de voz · Valentina/)).toBeTruthy()
    const audio = container.querySelector('audio')
    expect(audio?.getAttribute('src')).toBe('data:audio/ogg;base64,T2dnUw==')
    expect(audio?.hasAttribute('controls')).toBe(true)
    expect(screen.getByText('Claro que sí, con gusto.')).toBeTruthy()
    expect(screen.getByText(/Cuesta \$431\.290\.000\./)).toBeTruthy()
  })

  it('sin clave: dice cómo conectarla y no muestra reproductor', async () => {
    const { container } = await renderWithRouter(
      <VoiceBubble
        voice={voice({
          status: 'no_key',
          audio: null,
          transcript: null,
          textRest: null,
          voiceName: null,
          message:
            'Para probar la voz conecta tu cuenta de ElevenLabs en Conectores › Integraciones.',
        })}
      />,
    )
    expect(container.querySelector('audio')).toBeNull()
    expect(screen.getByText(/conecta tu cuenta de ElevenLabs/)).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Abrir Integraciones' })).toBeTruthy()
  })

  it('texto solamente: explica por qué', async () => {
    await renderWithRouter(
      <VoiceBubble
        voice={voice({
          status: 'text_only',
          audio: null,
          transcript: null,
          textRest: null,
          message: 'Saldría por texto: lleva datos.',
        })}
      />,
    )
    expect(screen.getByText(/Saldría por texto/)).toBeTruthy()
  })
})
