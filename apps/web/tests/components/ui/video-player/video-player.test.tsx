import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { initialMode } from '../../../../src/components/ui/video-player/adaptive-source'
import {
  bufferedEnd,
  formatTime,
  rateLabel,
  spokenTime,
} from '../../../../src/components/ui/video-player/format'
import { VideoPlayer } from '../../../../src/components/ui/video-player/index'

/** hls.js simulado: registra la configuración y las llamadas. */
const hlsState = vi.hoisted(() => ({
  supported: true,
  instances: [] as { config: Record<string, unknown>; source?: string; media?: unknown }[],
}))
vi.mock('hls.js/light', () => {
  class FakeHls {
    static Events = { ERROR: 'hlsError' }
    static ErrorTypes = { MEDIA_ERROR: 'mediaError' }
    static isSupported = () => hlsState.supported
    entry: (typeof hlsState.instances)[number]
    constructor(config: Record<string, unknown>) {
      this.entry = { config }
      hlsState.instances.push(this.entry)
    }
    on() {}
    loadSource(url: string) {
      this.entry.source = url
    }
    attachMedia(media: unknown) {
      this.entry.media = media
    }
    recoverMediaError() {}
    destroy() {}
  }
  return { default: FakeHls }
})

describe('formato de tiempo', () => {
  it('m:ss y h:mm:ss', () => {
    expect(formatTime(0)).toBe('0:00')
    expect(formatTime(75.9)).toBe('1:15')
    expect(formatTime(3725)).toBe('1:02:05')
    expect(formatTime(Number.NaN)).toBe('0:00')
  })
  it('texto para lectores de pantalla', () => {
    expect(spokenTime(75)).toBe('1 minuto 15 segundos')
    expect(spokenTime(3600)).toBe('1 hora')
    expect(spokenTime(0)).toBe('0 segundos')
  })
  it('tramo descargado que contiene el tiempo actual', () => {
    const ranges = {
      length: 2,
      start: (i: number) => [0, 30][i] as number,
      end: (i: number) => [10, 50][i] as number,
    } as TimeRanges
    expect(bufferedEnd(ranges, 5)).toBe(10)
    expect(bufferedEnd(ranges, 35)).toBe(50)
    expect(bufferedEnd(ranges, 20)).toBe(0)
    expect(rateLabel(1)).toBe('Normal')
    expect(rateLabel(1.5)).toBe('1,5×')
  })
})

describe('VideoPlayer', () => {
  beforeEach(() => {
    // happy-dom no reproduce medios: se simulan play/pause con sus eventos.
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (
      this: HTMLMediaElement,
    ) {
      Object.defineProperty(this, 'paused', { value: false, configurable: true })
      this.dispatchEvent(new Event('play'))
      return Promise.resolve()
    })
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (
      this: HTMLMediaElement,
    ) {
      Object.defineProperty(this, 'paused', { value: true, configurable: true })
      this.dispatchEvent(new Event('pause'))
    })
  })

  const setup = async () => {
    render(<VideoPlayer src="/media/t/v.mp4" poster="/media/t/p.webp" title="Recorrido sala" />)
    const region = await screen.findByRole('region', { name: 'Reproductor: Recorrido sala' })
    const video = region.querySelector('video') as HTMLVideoElement
    Object.defineProperty(video, 'duration', { value: 120, configurable: true })
    act(() => {
      video.dispatchEvent(new Event('loadedmetadata'))
    })
    return { region, video }
  }

  it('controles propios (sin controles nativos), póster y botón grande de reproducir', async () => {
    const { region, video } = await setup()
    expect(video.hasAttribute('controls')).toBe(false)
    // Póster como <img> (admite srcset); el <video> no descarga nada hasta reproducir.
    expect(region.querySelector('img')?.getAttribute('src')).toBe('/media/t/p.webp')
    expect(video.getAttribute('preload')).toBe('none')
    expect(video.getAttribute('src')).toBe('/media/t/v.mp4')
    expect(video.hasAttribute('playsinline')).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: 'Reproducir Recorrido sala' }))
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalled()
    expect(await screen.findByRole('button', { name: 'Pausar' })).toBeTruthy()
  })

  it('teclado: espacio, flechas (±5 s), M silencia y la barra informa la posición', async () => {
    const { region, video } = await setup()
    region.focus()
    fireEvent.keyDown(region, { key: 'ArrowRight' })
    expect(video.currentTime).toBe(5)
    fireEvent.keyDown(region, { key: 'l' })
    expect(video.currentTime).toBe(15)
    fireEvent.keyDown(region, { key: 'ArrowLeft' })
    expect(video.currentTime).toBe(10)
    fireEvent.keyDown(region, { key: '5' })
    expect(video.currentTime).toBe(60)
    fireEvent.keyDown(region, { key: 'm' })
    expect(video.muted).toBe(true)
    fireEvent.keyDown(region, { key: ' ' })
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalled()

    const slider = screen.getByRole('slider', { name: 'Posición del video' })
    expect(slider.getAttribute('aria-valuemax')).toBe('120')
    expect(slider.getAttribute('aria-valuetext')).toBe('1 minuto de 2 minutos')
    fireEvent.keyDown(slider, { key: 'End' })
    expect(video.currentTime).toBe(120)
  })

  it('menú de velocidad accesible', async () => {
    const { video } = await setup()
    await userEvent.click(screen.getByRole('button', { name: 'Velocidad: Normal' }))
    const menu = screen.getByRole('menu', { name: 'Velocidad de reproducción' })
    expect(menu.querySelectorAll('[role="menuitemradio"]')).toHaveLength(6)
    await userEvent.click(screen.getByRole('menuitemradio', { name: '1,5×' }))
    expect(video.playbackRate).toBe(1.5)
    expect(screen.queryByRole('menu')).toBeNull()
    expect(screen.getByRole('button', { name: 'Velocidad: 1,5×' })).toBeTruthy()
  })

  it('recuerda el volumen y muestra un error recuperable', async () => {
    const { region, video } = await setup()
    fireEvent.keyDown(region, { key: 'ArrowDown' })
    expect(JSON.parse(localStorage.getItem('inmo-video-volume') ?? '{}').volume).toBeCloseTo(0.9)
    act(() => {
      video.dispatchEvent(new Event('error'))
    })
    expect(screen.getByText('No se pudo reproducir el video.')).toBeTruthy()
    const load = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    expect(load).toHaveBeenCalled()
  })
})

describe('VideoPlayer: video adaptativo (HLS)', () => {
  beforeEach(() => {
    hlsState.supported = true
    hlsState.instances = []
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  })

  const renderHls = async () => {
    render(
      <VideoPlayer
        src="/media/t/v.mp4"
        hlsSrc="/media/t/hls-1/master.m3u8"
        poster="/media/t/poster.webp"
        posterVariants={[
          { url: '/media/t/poster-320.webp', width: 320, height: 180 },
          { url: '/media/t/poster-640.webp', width: 640, height: 360 },
          { url: '/media/t/poster.webp', width: 1280, height: 720 },
        ]}
        title="Recorrido"
      />,
    )
    const region = await screen.findByRole('region', { name: 'Reproductor: Recorrido' })
    return { region, video: region.querySelector('video') as HTMLVideoElement }
  }

  it('modo según el navegador: Safari nativo, el resto hls.js, sin HLS el MP4', () => {
    expect(initialMode('/m.m3u8', () => true)).toBe('native')
    expect(initialMode('/m.m3u8', () => false)).toBe('hlsjs')
    expect(initialMode(null, () => true)).toBe('mp4')
  })

  it('hls.js se carga al pulsar reproducir y arranca en la calidad más baja', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('')
    const { region, video } = await renderHls()
    // Póster liviano: srcset con las versiones por ancho.
    expect(region.querySelector('img')?.getAttribute('srcset')).toContain('poster-320.webp 320w')
    expect(video.getAttribute('src')).toBeNull()
    expect(hlsState.instances).toHaveLength(0)
    await userEvent.click(screen.getByRole('button', { name: 'Reproducir Recorrido' }))
    await vi.waitFor(() => expect(hlsState.instances).toHaveLength(1))
    const [hls] = hlsState.instances
    expect(hls?.config).toMatchObject({ startLevel: 0, capLevelToPlayerSize: true })
    expect(hls?.source).toBe('/media/t/hls-1/master.m3u8')
    expect(hls?.media).toBe(video)
    await vi.waitFor(() => expect(HTMLMediaElement.prototype.play).toHaveBeenCalled())
  })

  it('Safari: la playlist va directo en el <video>', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('maybe')
    const { video } = await renderHls()
    expect(video.getAttribute('src')).toBe('/media/t/hls-1/master.m3u8')
  })

  it('sin Media Source Extensions: respaldo en MP4', async () => {
    hlsState.supported = false
    vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('')
    const { video } = await renderHls()
    await userEvent.click(screen.getByRole('button', { name: 'Reproducir Recorrido' }))
    await vi.waitFor(() => expect(video.getAttribute('src')).toBe('/media/t/v.mp4'))
    expect(hlsState.instances).toHaveLength(0)
  })
})
