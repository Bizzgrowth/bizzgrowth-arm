import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { MIC_STORAGE_KEY } from '../../../../src/features/inbox/composer/use-voice-recorder'
import VoiceRecorder from '../../../../src/features/inbox/composer/voice-recorder'

/*
 * Grabadora tipo WhatsApp con `MediaRecorder` y `getUserMedia` simulados: grabar, pausar
 * (escuchar), continuar, cancelar y enviar; nivel en decibeles; mantener (soltar = enviar, deslizar a la
 * izquierda = cancelar, hacia arriba = bloquear); micrófono elegido entre todos y recordado;
 * permiso denegado con mensaje claro.
 */

class FakeRecorder extends EventTarget {
  static last: FakeRecorder | null = null
  static isTypeSupported = (t: string) => t === 'audio/webm;codecs=opus'
  state: 'inactive' | 'recording' | 'paused' = 'inactive'
  mimeType: string
  ondataavailable: ((e: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null
  constructor(_s: MediaStream, opts?: { mimeType?: string }) {
    super()
    this.mimeType = opts?.mimeType ?? 'audio/webm'
    FakeRecorder.last = this
  }
  start() {
    this.state = 'recording'
  }
  pause() {
    this.state = 'paused'
  }
  resume() {
    this.state = 'recording'
  }
  requestData() {
    const data = new Blob(['parcial'], { type: this.mimeType })
    this.ondataavailable?.({ data })
    this.dispatchEvent(Object.assign(new Event('dataavailable'), { data }))
  }
  stop() {
    this.ondataavailable?.({ data: new Blob(['audio'], { type: this.mimeType }) })
    this.state = 'inactive'
    this.onstop?.()
  }
}

const track = { stop: vi.fn() }
const getUserMedia = vi.fn()
const devices = [
  { kind: 'audioinput', deviceId: 'mic-1', label: 'Micrófono interno', groupId: 'g' },
  { kind: 'audioinput', deviceId: 'mic-2', label: 'Diadema USB', groupId: 'g' },
  { kind: 'videoinput', deviceId: 'cam', label: 'Cámara', groupId: 'g' },
]

beforeEach(() => {
  localStorage.clear()
  FakeRecorder.last = null
  getUserMedia.mockReset().mockResolvedValue({ getTracks: () => [track] })
  vi.stubGlobal('MediaRecorder', FakeRecorder)
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia,
      enumerateDevices: vi.fn().mockResolvedValue(devices),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    },
  })
  URL.createObjectURL = vi.fn(() => 'blob:prueba')
  URL.revokeObjectURL = vi.fn()
})
afterEach(() => {
  vi.unstubAllGlobals()
})

const ui = (props: Partial<Parameters<typeof VoiceRecorder>[0]> = {}) => {
  const onSend = vi.fn()
  const onClose = vi.fn()
  render(
    <TooltipProvider>
      <VoiceRecorder maxSeconds={900} hold={null} onSend={onSend} onClose={onClose} {...props} />
    </TooltipProvider>,
  )
  return { onSend, onClose }
}
const state = () => screen.getByTestId('voice-recorder').getAttribute('data-state')

describe('grabadora (bloqueada / manos libres)', () => {
  it('graba → pausa (UN reproductor, sin «detener» aparte) → continúa → envía', async () => {
    const { onSend } = ui()
    await waitFor(() => expect(state()).toBe('recording'))
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true })
    fireEvent.click(screen.getByRole('button', { name: 'Pausar grabación' }))
    expect(state()).toBe('paused')
    // En pausa ya se puede escuchar lo grabado (reproductor diferido).
    expect(await screen.findByTestId('audio-player')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Detener/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Continuar grabando' }))
    expect(state()).toBe('recording')
    expect(onSend).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Enviar nota de voz' }))
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    expect(onSend).toHaveBeenCalledWith(expect.any(Blob), expect.any(Number))
    expect((onSend.mock.calls[0] as [Blob])[0].type).toBe('audio/webm;codecs=opus')
    expect(track.stop).toHaveBeenCalled()
  })

  it('cancelar descarta (no envía) y libera el micrófono', async () => {
    const { onSend, onClose } = ui()
    await waitFor(() => expect(state()).toBe('recording'))
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar nota de voz' }))
    expect(onClose).toHaveBeenCalled()
    expect(onSend).not.toHaveBeenCalled()
    expect(track.stop).toHaveBeenCalled()
  })

  it('enviar mientras graba: detiene y envía en un paso', async () => {
    const { onSend } = ui()
    await waitFor(() => expect(state()).toBe('recording'))
    fireEvent.click(screen.getByRole('button', { name: 'Enviar nota de voz' }))
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
  })

  it('al llegar al tiempo máximo pasa sola a revisar', async () => {
    const now = vi.spyOn(performance, 'now')
    let t = 1_000
    now.mockImplementation(() => t)
    ui({ maxSeconds: 2 })
    await waitFor(() => expect(state()).toBe('recording'))
    t = 3_500
    await waitFor(() => expect(state()).toBe('review'))
    now.mockRestore()
  })

  it('permiso denegado: mensaje claro y reintento', async () => {
    getUserMedia.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'NotAllowedError' }))
    ui()
    expect((await screen.findByRole('alert')).textContent).toContain('Permite el uso del micrófono')
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    await waitFor(() => expect(state()).toBe('recording'))
  })

  it('micrófono: lista TODOS los de entrada y recuerda la elección', async () => {
    ui()
    await waitFor(() => expect(state()).toBe('recording'))
    fireEvent.pointerDown(screen.getByRole('button', { name: /Micrófono:/ }), { button: 0 })
    const usb = await screen.findByRole('menuitem', { name: 'Diadema USB' })
    expect(screen.queryByRole('menuitem', { name: 'Cámara' })).toBeNull()
    fireEvent.click(usb)
    expect(localStorage.getItem(MIC_STORAGE_KEY)).toBe('mic-2')
  })

  it('usa el micrófono recordado (y el predeterminado si ya no existe)', async () => {
    localStorage.setItem(MIC_STORAGE_KEY, 'mic-2')
    getUserMedia.mockRejectedValueOnce(
      Object.assign(new Error('x'), { name: 'OverconstrainedError' }),
    )
    ui()
    await waitFor(() => expect(state()).toBe('recording'))
    expect(getUserMedia).toHaveBeenNthCalledWith(1, { audio: { deviceId: { exact: 'mic-2' } } })
    expect(getUserMedia).toHaveBeenNthCalledWith(2, { audio: true })
  })
})

describe('mantener para grabar', () => {
  const hold = () => ({ x: 300, y: 500, at: Date.now() - 2_000 })

  it('soltar envía', async () => {
    const { onSend } = ui({ hold: hold() })
    await waitFor(() => expect(state()).toBe('recording'))
    fireEvent.pointerUp(window)
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
  })

  it('soltar mientras el navegador pide el permiso (clic en «Permitir») no envía: arranca bloqueada', async () => {
    let grant: (v: unknown) => void = () => {}
    getUserMedia.mockReturnValueOnce(new Promise((r) => (grant = r)))
    const { onSend } = ui({ hold: hold() })
    await waitFor(() => expect(state()).toBe('requesting'))
    fireEvent.pointerUp(window)
    grant({ getTracks: () => [track] })
    await waitFor(() => expect(state()).toBe('recording'))
    expect(onSend).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Pausar grabación' })).toBeTruthy()
  })

  it('deslizar a la izquierda cancela', async () => {
    const { onSend, onClose } = ui({ hold: hold() })
    await waitFor(() => expect(state()).toBe('recording'))
    fireEvent.pointerMove(window, { clientX: 150, clientY: 500 })
    expect(onClose).toHaveBeenCalled()
    expect(onSend).not.toHaveBeenCalled()
  })

  it('deslizar hacia arriba bloquea (manos libres): soltar ya no envía', async () => {
    const { onSend } = ui({ hold: hold() })
    await waitFor(() => expect(state()).toBe('recording'))
    fireEvent.pointerMove(window, { clientX: 300, clientY: 420 })
    fireEvent.pointerUp(window)
    expect(onSend).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Pausar grabación' })).toBeTruthy()
  })
})

describe('nivel de entrada (onda)', () => {
  it('voz normal se ve a media altura y el ruido de fondo casi plano', async () => {
    const { levelFromRms } = await import(
      '../../../../src/features/inbox/composer/use-voice-recorder'
    )
    expect(levelFromRms(0.003)).toBe(0)
    expect(levelFromRms(0.05)).toBeGreaterThan(0.5)
    expect(levelFromRms(0.5)).toBe(1)
  })
})
