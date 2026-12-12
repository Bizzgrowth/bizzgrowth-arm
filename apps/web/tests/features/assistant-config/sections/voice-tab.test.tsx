import {
  type AssistantVoiceConfig,
  type AssistantVoiceState,
  assistantVoiceConfigSchema,
  defaultAssistantConfig,
  type VoiceCatalog,
} from '@inmobiliaria/contracts'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import VoiceTab from '@/features/assistant-config/sections/voice-tab'
import { mismatchedVoices, nameGender } from '@/features/assistant-config/voice-gender'
import { makeState } from '../../../support/assistant-config'
import { renderWithRouter } from '../../../support/utils'
import { stubApi } from '../../settings/test-helpers'

/*
 * Empleado IA › Voz: grupo de voces de la cuenta, modo de asignación, cuándo habla y largo
 * máximo; avisa (sin bloquear) si el género de la voz no coincide con el nombre del Empleado IA.
 */

const VALENTINA = {
  voice_id: 'voz_valentina',
  name: 'Valentina',
  gender: 'female' as const,
  accent: 'colombiano',
  preview_url: 'https://cdn.test/v/valentina.mp3',
}
const CAMILO = {
  voice_id: 'voz_camilo',
  name: 'Camilo',
  gender: 'male' as const,
  accent: 'paisa',
  preview_url: 'https://cdn.test/v/camilo.mp3',
}
const CATALOG: VoiceCatalog = {
  plan: {
    tier: 'creator',
    status: 'active',
    creditsUsed: 1200,
    creditsLimit: 100000,
    creditsLeft: 98800,
    resetsAt: null,
  },
  voices: [VALENTINA, CAMILO],
}
const state = (over: Partial<AssistantVoiceState> = {}): AssistantVoiceState => ({
  config: assistantVoiceConfigSchema.parse({}),
  connected: true,
  keyLast4: 'k3Yz',
  updatedAt: null,
  ...over,
})
const assistant = (name: string | null) => {
  const draft = defaultAssistantConfig()
  draft.nodes.welcome.assistant_name = name
  return makeState({ draft })
}

describe('Empleado IA › Voz', () => {
  it('sin clave de ElevenLabs avisa cómo conectarla y no ofrece voces', async () => {
    stubApi({
      'GET /v1/assistant/voice': () => ({ body: state({ connected: false, keyLast4: null }) }),
    })
    await renderWithRouter(<VoiceTab canManage />)
    expect(await screen.findByText('Conecta tu cuenta de ElevenLabs')).toBeTruthy()
    expect(screen.getByRole('link', { name: /Conectores › Integraciones/ })).toBeTruthy()
    expect(screen.queryByText('Voces del Empleado IA')).toBeNull()
    expect(screen.getByRole('switch', { name: 'Activar voz' }).hasAttribute('disabled')).toBe(true)
  })

  it('elegir voces, activar y guardar envía la configuración válida', async () => {
    const { calls } = stubApi({
      'GET /v1/assistant/voice': () => ({ body: state() }),
      'GET /v1/assistant/voice/catalog': () => ({ body: CATALOG }),
      'GET /v1/assistant': () => ({ body: assistant(null) }),
      'PUT /v1/assistant/voice': (c) => ({
        body: state({
          config: c.body as AssistantVoiceConfig,
          updatedAt: '2026-11-30T12:00:00.000Z',
        }),
      }),
    })
    await renderWithRouter(<VoiceTab canManage />)
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Usar la voz de Valentina' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Usar la voz de Camilo' }))
    await userEvent.click(screen.getByRole('switch', { name: 'Activar voz' }))
    await userEvent.click(screen.getByRole('radio', { name: /Una voz para todos/ }))
    await userEvent.click(screen.getByRole('radio', { name: /Un porcentaje de las respuestas/ }))
    expect(
      await screen.findByRole('slider', { name: 'Porcentaje de respuestas en voz' }),
    ).toBeTruthy()
    const bar = await screen.findByRole('region', { name: 'Guardar cambios' })
    await userEvent.click(within(bar).getByRole('button', { name: 'Guardar cambios' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true))
    const body = calls.find((c) => c.method === 'PUT')?.body
    expect(assistantVoiceConfigSchema.safeParse(body).success).toBe(true)
    expect(body).toMatchObject({
      enabled: true,
      assignment: 'shared',
      trigger: 'percent',
      percent: 50,
      voices: [{ voice_id: 'voz_valentina' }, { voice_id: 'voz_camilo' }],
    })
  })

  it('avisa (sin bloquear) si la voz no coincide con el género del nombre del Empleado IA', async () => {
    stubApi({
      'GET /v1/assistant/voice': () => ({
        body: state({
          config: assistantVoiceConfigSchema.parse({ enabled: true, voices: [CAMILO] }),
        }),
      }),
      'GET /v1/assistant/voice/catalog': () => ({ body: CATALOG }),
      'GET /v1/assistant': () => ({ body: assistant('Camila') }),
    })
    await renderWithRouter(<VoiceTab canManage />)
    expect(await screen.findByText(/Tu Empleado IA se presenta como «Camila»/)).toBeTruthy()
    expect(
      screen.getByRole('checkbox', { name: 'Usar la voz de Camilo' }).hasAttribute('disabled'),
    ).toBe(false)
  })

  it('sin permiso para editar queda en solo lectura', async () => {
    stubApi({
      'GET /v1/assistant/voice': () => ({ body: state() }),
      'GET /v1/assistant/voice/catalog': () => ({ body: CATALOG }),
      'GET /v1/assistant': () => ({ body: assistant(null) }),
    })
    await renderWithRouter(<VoiceTab canManage={false} />)
    expect((await screen.findAllByText('Solo lectura')).length).toBeGreaterThan(0)
    const box = await screen.findByRole('checkbox', { name: 'Usar la voz de Valentina' })
    expect(box.hasAttribute('disabled')).toBe(true)
    expect(screen.queryByRole('region', { name: 'Guardar cambios' })).toBeNull()
  })
})

describe('género del nombre del Empleado IA', () => {
  it('deduce el género probable y solo advierte cuando hay desacuerdo claro', () => {
    expect(nameGender('Camila Restrepo')).toBe('female')
    expect(nameGender('Sebastián')).toBe('unknown')
    expect(nameGender('Mateo')).toBe('male')
    expect(nameGender(null)).toBe('unknown')
    expect(mismatchedVoices('Camila', [CAMILO, VALENTINA])).toEqual(['Camilo'])
    expect(mismatchedVoices(null, [CAMILO])).toEqual([])
    expect(mismatchedVoices('Camila', [{ name: 'X', gender: 'unknown' }])).toEqual([])
  })
})
