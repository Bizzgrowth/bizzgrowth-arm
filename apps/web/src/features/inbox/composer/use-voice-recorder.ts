import { useCallback, useEffect, useRef, useState } from 'react'

/*
 * Grabadora de notas de voz, como WhatsApp. Estados:
 *   idle → requesting (permiso del micrófono) → recording ⇄ paused → review (escuchar) → idle
 * y desde cualquiera, `cancel()` → idle (descarta). `stop()` pasa a revisar; el envío lo hace
 * quien la usa con `blob`. Funciona con Chrome/Edge/Firefox (WebM/Opus u OGG/Opus) y Safari/iOS
 * (MP4/AAC): el servidor la convierte a nota de voz real (OGG/Opus) para WhatsApp.
 *  - Micrófono: TODOS los de entrada (`enumerateDevices`), elegible y recordado en el navegador.
 *  - Nivel de entrada en vivo (AnalyserNode) en escala de decibeles (voz normal ≈ media altura,
 *    silencio ≈ 0, como la onda de WhatsApp) y temporizador sin contar las pausas.
 *  - Tiempo máximo (Configuración › Bandeja): al llegar, pasa sola a revisar.
 */

export type RecorderState = 'idle' | 'requesting' | 'recording' | 'paused' | 'review' | 'error'

export const MIC_STORAGE_KEY = 'inbox.voice.mic'

const PREFERRED_TYPES = [
  'audio/webm;codecs=opus',
  'audio/ogg;codecs=opus',
  'audio/mp4;codecs=mp4a.40.2',
  'audio/mp4',
  'audio/aac',
]

export function pickMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return undefined
  }
  return PREFERRED_TYPES.find((t) => MediaRecorder.isTypeSupported(t))
}

const readMic = () => {
  try {
    return localStorage.getItem(MIC_STORAGE_KEY)
  } catch {
    return null
  }
}

/** Mensaje claro según el error de `getUserMedia`. */
export function micErrorMessage(err: unknown): string {
  const name = err instanceof DOMException || err instanceof Error ? err.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Permite el uso del micrófono en el navegador para grabar notas de voz.'
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'No se encontró el micrófono elegido. Conecta uno o elige otro.'
  }
  if (name === 'NotReadableError') return 'El micrófono está ocupado por otra aplicación.'
  return 'No se pudo usar el micrófono.'
}

/** RMS (0–1) → nivel visible 0–1 en decibeles: −50 dB (ruido de fondo) = 0, −10 dB = 1. */
export function levelFromRms(rms: number): number {
  const db = 20 * Math.log10(rms + 1e-8)
  return Math.min(1, Math.max(0, (db + 50) / 40))
}

export function useVoiceRecorder(opts: { maxSeconds: number }) {
  const [state, setState] = useState<RecorderState>('idle')
  const [elapsed, setElapsed] = useState(0)
  const [level, setLevel] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [blob, setBlob] = useState<Blob | null>(null)
  /** Lo grabado hasta la pausa (para escucharlo antes de seguir o enviar). */
  const [partial, setPartial] = useState<Blob | null>(null)
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [deviceId, setDeviceIdState] = useState<string | null>(readMic)
  const rec = useRef<MediaRecorder | null>(null)
  const stream = useRef<MediaStream | null>(null)
  const chunks = useRef<Blob[]>([])
  const discard = useRef(false)
  const clock = useRef({ startedAt: 0, accumulated: 0 })
  const audioCtx = useRef<AudioContext | null>(null)
  const raf = useRef(0)

  const refreshDevices = useCallback(async () => {
    try {
      const all = await navigator.mediaDevices?.enumerateDevices()
      setDevices((all ?? []).filter((d) => d.kind === 'audioinput'))
    } catch {
      setDevices([])
    }
  }, [])

  useEffect(() => {
    void refreshDevices()
    const md = navigator.mediaDevices
    md?.addEventListener?.('devicechange', refreshDevices)
    return () => md?.removeEventListener?.('devicechange', refreshDevices)
  }, [refreshDevices])

  const release = useCallback(() => {
    cancelAnimationFrame(raf.current)
    for (const t of stream.current?.getTracks() ?? []) t.stop()
    stream.current = null
    void audioCtx.current?.close().catch(() => {})
    audioCtx.current = null
    setLevel(0)
  }, [])

  useEffect(() => () => release(), [release])

  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())
  const currentSeconds = () =>
    (clock.current.accumulated + (clock.current.startedAt ? now() - clock.current.startedAt : 0)) /
    1000

  const meter = (s: MediaStream) => {
    const Ctx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctx) return
    try {
      const ctx = new Ctx()
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 512
      ctx.createMediaStreamSource(s).connect(analyser)
      audioCtx.current = ctx
      const data = new Uint8Array(analyser.fftSize)
      let smooth = 0
      const tick = () => {
        analyser.getByteTimeDomainData(data)
        let sum = 0
        for (const v of data) sum += ((v - 128) / 128) ** 2
        const norm = levelFromRms(Math.sqrt(sum / data.length))
        // Sube al instante y baja suave (la onda no parpadea entre sílabas).
        smooth = Math.max(norm, smooth * 0.85)
        setLevel(smooth)
        raf.current = requestAnimationFrame(tick)
      }
      tick()
    } catch {
      // El medidor es visual: sin AudioContext se graba igual.
    }
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: `meter` y `now` solo usan refs
  const start = useCallback(async () => {
    setError(null)
    setBlob(null)
    setElapsed(0)
    discard.current = false
    chunks.current = []
    clock.current = { startedAt: 0, accumulated: 0 }
    setState('requesting')
    let s: MediaStream
    try {
      const wanted = deviceId ? { deviceId: { exact: deviceId } } : true
      try {
        s = await navigator.mediaDevices.getUserMedia({ audio: wanted })
      } catch (err) {
        // El micrófono recordado ya no está: se usa el predeterminado.
        if (!deviceId) throw err
        s = await navigator.mediaDevices.getUserMedia({ audio: true })
      }
    } catch (err) {
      setError(micErrorMessage(err))
      setState('error')
      return
    }
    stream.current = s
    void refreshDevices() // con permiso, los nombres de los micrófonos ya se ven
    const mimeType = pickMimeType()
    const r = new MediaRecorder(s, mimeType ? { mimeType } : undefined)
    rec.current = r
    r.ondataavailable = (e) => {
      if (e.data.size) chunks.current.push(e.data)
    }
    r.onstop = () => {
      release()
      if (discard.current) return
      setBlob(new Blob(chunks.current, { type: r.mimeType || mimeType || 'audio/webm' }))
      setState('review')
    }
    r.start(250)
    clock.current.startedAt = now()
    meter(s)
    setState('recording')
  }, [deviceId, refreshDevices, release])

  // Temporizador (y corte al llegar al máximo).
  // biome-ignore lint/correctness/useExhaustiveDependencies: el reloj vive en refs
  useEffect(() => {
    if (state !== 'recording') return
    const id = setInterval(() => {
      const secs = currentSeconds()
      setElapsed(secs)
      if (secs >= opts.maxSeconds) {
        clock.current.accumulated += now() - clock.current.startedAt
        clock.current.startedAt = 0
        rec.current?.stop()
      }
    }, 200)
    return () => clearInterval(id)
  }, [state, opts.maxSeconds])

  const pause = () => {
    if (rec.current?.state !== 'recording' || typeof rec.current.pause !== 'function') return
    rec.current.pause()
    // Lo grabado hasta aquí, para escucharlo en pausa (como WhatsApp).
    const r = rec.current
    const build = () => setPartial(new Blob(chunks.current, { type: r.mimeType || 'audio/webm' }))
    if (typeof r.requestData === 'function') {
      r.addEventListener('dataavailable', build, { once: true })
      r.requestData()
    } else build()
    clock.current.accumulated += now() - clock.current.startedAt
    clock.current.startedAt = 0
    setElapsed(currentSeconds())
    setState('paused')
  }
  const resume = () => {
    if (rec.current?.state !== 'paused') return
    rec.current.resume()
    setPartial(null)
    clock.current.startedAt = now()
    setState('recording')
  }
  const stop = () => {
    if (!rec.current || rec.current.state === 'inactive') return
    if (clock.current.startedAt) clock.current.accumulated += now() - clock.current.startedAt
    clock.current.startedAt = 0
    setElapsed(currentSeconds())
    rec.current.stop()
  }
  const cancel = () => {
    discard.current = true
    if (rec.current && rec.current.state !== 'inactive') rec.current.stop()
    release()
    setBlob(null)
    setElapsed(0)
    setState('idle')
  }
  const setDeviceId = (id: string) => {
    setDeviceIdState(id)
    try {
      localStorage.setItem(MIC_STORAGE_KEY, id)
    } catch {
      // Sin almacenamiento: se elige de nuevo la próxima vez.
    }
  }

  return {
    state,
    elapsed,
    level,
    error,
    blob,
    partial,
    devices,
    deviceId,
    canPause: typeof MediaRecorder !== 'undefined' && 'pause' in MediaRecorder.prototype,
    start,
    pause,
    resume,
    stop,
    cancel,
    setDeviceId,
    reset: () => {
      setBlob(null)
      setElapsed(0)
      setState('idle')
    },
  }
}
