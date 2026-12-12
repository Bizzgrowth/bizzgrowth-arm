import type { Message } from '@inmobiliaria/contracts'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AudioPlayer, { SPEEDS } from '../../../../src/features/inbox/messages/audio-player'
import { ALBUM_GAP_MS, groupAlbums } from '../../../../src/features/inbox/messages/group'

/*
 * Álbumes (fotos/videos en ráfaga del mismo autor → cuadrícula) y reproductor de audio
 * (reproducir/pausar, adelantar/atrasar 5 s, velocidades 0,25×–2× y arrastrar en la onda).
 */

const base = Date.parse('2026-11-28T15:00:00Z')
let seq = 0
const msg = (over: Partial<Message> & { at: number }): Message => ({
  id: `m${++seq}`,
  conversationId: 'c1',
  role: 'user',
  content: '',
  whatsappMessageId: null,
  tokensUsed: 0,
  createdAt: new Date(base + over.at).toISOString(),
  ...over,
})
const photo = (at: number, over: Partial<Message> = {}) =>
  msg({
    at,
    kind: 'image',
    media: {
      url: '/x.jpg',
      mime: 'image/jpeg',
      size: 1,
      name: null,
      width: null,
      height: null,
      durationMs: null,
      previewUrl: null,
      thumbUrl: null,
      posterUrl: null,
      playUrl: null,
      waveform: null,
      animated: false,
      voice: false,
      caption: null,
      transcript: null,
      status: 'ready',
    },
    ...over,
  })

describe('groupAlbums', () => {
  it('4+ fotos seguidas del mismo autor en menos de 60 s → un álbum', () => {
    const items = groupAlbums([photo(0), photo(5_000), photo(10_000), photo(15_000), photo(20_000)])
    expect(items).toHaveLength(1)
    expect(items[0]?.kind).toBe('album')
  })

  it('se corta con texto en medio, otro autor, más de 60 s o un pie de foto intermedio', () => {
    const text = msg({ at: 12_000, kind: 'text', content: 'mira' })
    const split = groupAlbums([photo(0), photo(5_000), text, photo(14_000), photo(16_000)])
    expect(split.map((i) => i.kind)).toEqual(['msg', 'msg', 'msg', 'msg', 'msg'])
    const late = groupAlbums([photo(0), photo(1), photo(2), photo(3 + ALBUM_GAP_MS + 1)])
    expect(late.every((i) => i.kind === 'msg')).toBe(true)
    const mixed = groupAlbums([photo(0), photo(1, { role: 'assistant' }), photo(2), photo(3)])
    expect(mixed.every((i) => i.kind === 'msg')).toBe(true)
    // El pie del PRIMERO es el del álbum; uno en medio lo parte.
    const captioned = groupAlbums([
      photo(0, {
        media: { ...(photo(0).media as NonNullable<Message['media']>), caption: 'sala' },
      }),
      photo(1),
      photo(2),
      photo(3),
    ])
    expect(captioned[0]?.kind).toBe('album')
  })

  it('menos de 4 quedan sueltas (como WhatsApp); lo eliminado o citado no se agrupa', () => {
    expect(groupAlbums([photo(0), photo(1), photo(2)]).every((i) => i.kind === 'msg')).toBe(true)
    const withDeleted = groupAlbums([
      photo(0),
      photo(1),
      photo(2, { deletedAt: '2026-11-28T15:00:00Z' }),
      photo(3),
    ])
    expect(withDeleted.every((i) => i.kind === 'msg')).toBe(true)
  })
})

describe('AudioPlayer', () => {
  let play: ReturnType<typeof vi.fn>
  beforeEach(() => {
    play = vi.fn(function (this: HTMLMediaElement) {
      this.dispatchEvent(new Event('play'))
      return Promise.resolve()
    })
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(play as never)
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (
      this: HTMLMediaElement,
    ) {
      this.dispatchEvent(new Event('pause'))
    })
  })
  afterEach(() => vi.restoreAllMocks())

  it('reproduce y pausa; ±5 s; velocidades 1 → 1,25 → 1,5 → 2 → 0,25 → 0,5 → 1', async () => {
    render(<AudioPlayer src="/nota.ogg" durationMs={60_000} waveform={[10, 50, 90]} voice />)
    const audio = document.querySelector('audio') as HTMLAudioElement
    Object.defineProperty(audio, 'duration', { value: 60, configurable: true })
    fireEvent.click(screen.getByRole('button', { name: 'Reproducir' }))
    expect(play).toHaveBeenCalled()
    expect(await screen.findByRole('button', { name: 'Pausar' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Adelantar 5 segundos' }))
    expect(audio.currentTime).toBe(5)
    fireEvent.click(screen.getByRole('button', { name: 'Adelantar 5 segundos' }))
    fireEvent.click(screen.getByRole('button', { name: 'Atrasar 5 segundos' }))
    expect(audio.currentTime).toBe(5)
    // Teclado sobre la onda.
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Posición del audio' }), {
      key: 'ArrowRight',
    })
    expect(audio.currentTime).toBe(10)

    const labels: string[] = []
    for (let i = 0; i < SPEEDS.length; i++) {
      const btn = screen.getByRole('button', { name: /Cambiar velocidad/ })
      labels.push(btn.textContent ?? '')
      fireEvent.click(btn)
    }
    expect(labels).toEqual(['1×', '1,25×', '1,5×', '2×', '0,25×', '0,5×'])
    expect(audio.playbackRate).toBe(1)
    fireEvent.click(screen.getByRole('button', { name: /Cambiar velocidad/ }))
    expect(audio.playbackRate).toBe(1.25)

    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Pausar' }))
    })
    expect(screen.getByRole('button', { name: 'Reproducir' })).toBeTruthy()
  })

  it('no adelanta más allá del final ni atrasa antes de 0', () => {
    render(<AudioPlayer src="/a.ogg" durationMs={8_000} />)
    const audio = document.querySelector('audio') as HTMLAudioElement
    Object.defineProperty(audio, 'duration', { value: 8, configurable: true })
    fireEvent.click(screen.getByRole('button', { name: 'Atrasar 5 segundos' }))
    expect(audio.currentTime).toBe(0)
    fireEvent.click(screen.getByRole('button', { name: 'Adelantar 5 segundos' }))
    fireEvent.click(screen.getByRole('button', { name: 'Adelantar 5 segundos' }))
    expect(audio.currentTime).toBe(8)
  })
})
