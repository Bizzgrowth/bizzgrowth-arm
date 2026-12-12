import { publicSettingsSchema, type Tenant, tenantSettingsSchema } from '@inmobiliaria/contracts'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import InboxTab from '@/features/settings/tabs/inbox-tab'
import { renderWithSession, stubApi } from '../test-helpers'

/*
 * Configuración › Bandeja: qué entiende el Empleado IA de los adjuntos de los clientes
 * (interruptor, minutos de audio, MB, páginas) y si el equipo ve las transcripciones. Sin código.
 */

const NOW = '2026-11-30T15:00:00.000Z'
const tenant = (): Tenant => ({
  id: '7a1d3c5e-2b4f-4d6a-8c1e-3f5a7b9d1c00',
  name: 'Inmobiliaria Sol',
  slug: 'sol',
  logoUrl: null,
  logoSourceUrl: null,
  logoCrop: null,
  plan: 'esencial',
  botPrompt: null,
  settings: tenantSettingsSchema.parse({}),
  publicSettings: publicSettingsSchema.parse({}),
  publicCatalogUrl: 'https://app.test/p/sol',
  createdAt: NOW,
  updatedAt: NOW,
})

const AUDIO = 'Duración máxima de un audio que se transcribe'
const SIZE = 'Tamaño máximo de un archivo que se envía a la IA'
const PAGES = 'Páginas de un documento que lee'
const isDisabled = (el: HTMLElement) =>
  el.getAttribute('aria-disabled') === 'true' || el.hasAttribute('data-disabled')

afterEach(() => vi.unstubAllGlobals())

describe('Configuración › Bandeja: audios, fotos y documentos de los clientes', () => {
  it('valores por defecto (encendido, 5 min, 16 MB, 10 páginas, transcripciones visibles)', async () => {
    stubApi({ 'GET /v1/tenant': () => ({ body: tenant() }) })
    renderWithSession(<InboxTab canManage />)
    const audio = await screen.findByRole('slider', { name: AUDIO })
    expect(audio.getAttribute('aria-valuenow')).toBe('5')
    expect([audio.getAttribute('aria-valuemin'), audio.getAttribute('aria-valuemax')]).toEqual([
      '1',
      '15',
    ])
    expect(screen.getByRole('slider', { name: SIZE }).getAttribute('aria-valuenow')).toBe('16')
    expect(screen.getByRole('slider', { name: PAGES }).getAttribute('aria-valuenow')).toBe('10')
    const on = screen.getByRole('switch', { name: 'Entender audios, imágenes y documentos' })
    const show = screen.getByRole('switch', { name: 'Mostrar al equipo las transcripciones' })
    expect([on.getAttribute('aria-checked'), show.getAttribute('aria-checked')]).toEqual([
      'true',
      'true',
    ])
  })

  it('el admin cambia los topes y oculta las transcripciones: se guarda en settings.inbox', async () => {
    const api = stubApi({
      'GET /v1/tenant': () => ({ body: tenant() }),
      'PATCH /v1/tenant': () => ({ body: tenant() }),
    })
    renderWithSession(<InboxTab canManage />)
    fireEvent.keyDown(await screen.findByRole('slider', { name: AUDIO }), { key: 'ArrowRight' })
    expect(await screen.findByText('6 min')).toBeTruthy()
    await userEvent.click(
      screen.getByRole('switch', { name: 'Mostrar al equipo las transcripciones' }),
    )
    await userEvent.click(screen.getByRole('button', { name: /Guardar/ }))
    await waitFor(() => expect(api.calls.some((c) => c.method === 'PATCH')).toBe(true))
    const patch = api.calls.find((c) => c.method === 'PATCH')?.body as {
      settings: { inbox: Record<string, unknown> }
    }
    expect(patch.settings.inbox).toMatchObject({
      ai_media_understanding: true,
      ai_audio_max_minutes: 6,
      ai_media_max_mb: 16,
      ai_document_max_pages: 10,
      show_transcripts: false,
    })
  })

  it('al apagarlo, los topes quedan deshabilitados (ya no aplican)', async () => {
    stubApi({ 'GET /v1/tenant': () => ({ body: tenant() }) })
    renderWithSession(<InboxTab canManage />)
    const audio = await screen.findByRole('slider', { name: AUDIO })
    expect(isDisabled(audio)).toBe(false)
    await userEvent.click(
      screen.getByRole('switch', { name: 'Entender audios, imágenes y documentos' }),
    )
    expect(isDisabled(screen.getByRole('slider', { name: AUDIO }))).toBe(true)
    expect(isDisabled(screen.getByRole('slider', { name: PAGES }))).toBe(true)
  })

  it('por defecto transcribe el servidor propio (gratis); el admin elige «Solo propio»', async () => {
    const api = stubApi({
      'GET /v1/tenant': () => ({ body: tenant() }),
      'PATCH /v1/tenant': () => ({ body: tenant() }),
    })
    renderWithSession(<InboxTab canManage />)
    const user = userEvent.setup()
    const who = await screen.findByRole('combobox', { name: 'Quién transcribe las notas de voz' })
    expect(who.textContent).toContain('Propio (gratis)')
    expect(screen.getByText(/en nuestro servidor, sin costo/)).toBeTruthy()
    await user.click(who)
    await user.click(await screen.findByRole('option', { name: 'Solo propio' }))
    expect(screen.getByText(/el audio nunca sale a otra empresa/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: /Guardar/ }))
    await waitFor(() => expect(api.calls.some((c) => c.method === 'PATCH')).toBe(true))
    const patch = api.calls.find((c) => c.method === 'PATCH')?.body as {
      settings: { inbox: Record<string, unknown> }
    }
    expect(patch.settings.inbox).toMatchObject({ ai_transcription_provider: 'own_only' })
  })

  it('sin permiso de administrar todo queda deshabilitado', async () => {
    stubApi({ 'GET /v1/tenant': () => ({ body: tenant() }) })
    renderWithSession(<InboxTab canManage={false} />, { role: 'agent' })
    expect(isDisabled(await screen.findByRole('slider', { name: SIZE }))).toBe(true)
    const on = screen.getByRole('switch', { name: 'Entender audios, imágenes y documentos' })
    expect((on as HTMLButtonElement).disabled).toBe(true)
    const who = screen.getByRole('combobox', { name: 'Quién transcribe las notas de voz' })
    expect(who.hasAttribute('disabled') || who.getAttribute('data-disabled') !== null).toBe(true)
  })
})
