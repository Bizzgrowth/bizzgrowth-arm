import { ChevronLeft, Lock, Mic, Pause, Send, Trash2 } from 'lucide-react'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { clock } from '../messages/format'
import { MicPicker } from './mic-picker'
import { useVoiceRecorder } from './use-voice-recorder'

const AudioPlayer = lazy(() => import('../messages/audio-player'))

/*
 * Grabadora tipo WhatsApp, chunk diferido. Dos modos:
 *  - MANTENER: se graba mientras se sostiene el micrófono; al soltar se envía. Deslizar a la
 *    izquierda cancela; deslizar hacia arriba BLOQUEA (manos libres, para audios largos). Un toque
 *    corto también deja la grabación bloqueada.
 *  - BLOQUEADA (como WhatsApp Web): papelera, onda en vivo, pausar → escuchar lo grabado con UN
 *    reproductor → continuar grabando, y enviar. Sin botón «detener» aparte (duplicaba al
 *    reproductor). Temporizador, onda de entrada y micrófono elegible.
 *  - Si el navegador pide el permiso del micrófono, el clic en «Permitir» no cuenta como soltar:
 *    la grabación queda bloqueada y arranca sola al conceder.
 */

const CANCEL_PX = 100
const LOCK_PX = 60
const TAP_MS = 350

export interface VoiceRecorderProps {
  maxSeconds: number
  /** Punto donde empezó a sostenerse el micrófono (modo mantener); null = bloqueada desde ya. */
  hold: { x: number; y: number; at: number } | null
  onSend: (blob: Blob, durationMs: number) => void
  onClose: () => void
}

export default function VoiceRecorder({ maxSeconds, hold, onSend, onClose }: VoiceRecorderProps) {
  const r = useVoiceRecorder({ maxSeconds })
  const [locked, setLocked] = useState(hold === null)
  const [drag, setDrag] = useState({ dx: 0, dy: 0 })
  const sendOnStop = useRef(false)
  const started = useRef(false)
  // La grabadora cambia en cada cuadro (nivel): los oyentes leen la última por referencia.
  const live = useRef(r)
  live.current = r

  // biome-ignore lint/correctness/useExhaustiveDependencies: arranca una sola vez al montarse
  useEffect(() => {
    if (started.current) return
    started.current = true
    void r.start()
  }, [])

  // Modo mantener: seguimiento del dedo/ratón fuera del botón.
  useEffect(() => {
    if (!hold || locked) return
    const move = (e: PointerEvent) => {
      if (live.current.state === 'requesting') return
      const dx = Math.min(0, e.clientX - hold.x)
      const dy = Math.min(0, e.clientY - hold.y)
      setDrag({ dx, dy })
      if (dx < -CANCEL_PX) {
        live.current.cancel()
        onClose()
      } else if (dy < -LOCK_PX) {
        setLocked(true)
        setDrag({ dx: 0, dy: 0 })
      }
    }
    const up = () => {
      // Soltar mientras el navegador pide el permiso (clic en «Permitir»): manos libres.
      if (live.current.state === 'requesting' || Date.now() - hold.at < TAP_MS) {
        setLocked(true) // toque corto = manos libres
        return
      }
      sendOnStop.current = true
      live.current.stop()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up, { once: true })
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
  }, [hold, locked, onClose])

  useEffect(() => {
    if (r.state === 'review' && r.blob && sendOnStop.current) {
      sendOnStop.current = false
      onSend(r.blob, Math.round(r.elapsed * 1000))
    }
  }, [r.state, r.blob, r.elapsed, onSend])

  const reviewUrl = useMemo(() => {
    const b = r.state === 'review' ? r.blob : r.state === 'paused' ? r.partial : null
    return b && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(b) : null
  }, [r.state, r.blob, r.partial])
  useEffect(() => () => void (reviewUrl && URL.revokeObjectURL(reviewUrl)), [reviewUrl])

  const close = () => {
    r.cancel()
    onClose()
  }
  const send = () => {
    if (r.state === 'review' && r.blob) onSend(r.blob, Math.round(r.elapsed * 1000))
    else {
      sendOnStop.current = true
      r.stop()
    }
  }

  if (r.state === 'error') {
    return (
      <div
        className="flex flex-wrap items-center gap-2 rounded-xl bg-destructive/10 px-3 py-2 text-sm"
        role="alert"
      >
        <span className="min-w-0 flex-1 text-destructive">{r.error}</span>
        <MicPicker devices={r.devices} value={r.deviceId} onChange={r.setDeviceId} />
        <Button size="sm" variant="outline" onClick={() => void r.start()}>
          Reintentar
        </Button>
        <Button size="sm" variant="ghost" onClick={onClose}>
          Cerrar
        </Button>
      </div>
    )
  }

  const recording = r.state === 'recording' || r.state === 'requesting'
  const remaining = Math.max(0, maxSeconds - r.elapsed)
  return (
    <div
      className="relative flex min-h-12 flex-wrap items-center gap-2"
      data-testid="voice-recorder"
      data-state={r.state}
    >
      {!locked && hold && (
        <span
          className="pointer-events-none absolute -top-16 right-0 grid h-14 w-10 place-items-center rounded-full border bg-card text-muted-foreground shadow-sm transition"
          style={{ transform: `translateY(${Math.max(drag.dy, -LOCK_PX)}px)` }}
          aria-hidden="true"
        >
          <Lock className="size-4" />
        </span>
      )}
      <Button
        variant="ghost"
        size="icon"
        className="shrink-0 rounded-full text-destructive"
        onClick={close}
        aria-label="Cancelar nota de voz"
      >
        <Trash2 />
      </Button>
      <div className="flex min-w-0 flex-1 basis-56 items-center gap-2 overflow-hidden rounded-full bg-muted/70 px-3 py-1.5">
        {r.state === 'review' || (r.state === 'paused' && reviewUrl) ? (
          reviewUrl && (
            <Suspense fallback={<span className="text-xs">Cargando…</span>}>
              <AudioPlayer src={reviewUrl} durationMs={r.elapsed * 1000} />
            </Suspense>
          )
        ) : (
          <>
            <span
              className={cn(
                'size-2.5 shrink-0 rounded-full bg-destructive',
                recording && 'animate-pulse',
              )}
              aria-hidden="true"
            />
            <span className="font-medium text-sm tabular-nums" aria-live="off">
              {clock(r.elapsed)}
            </span>
            <Waveform level={r.level} active={r.state === 'recording'} />
            {!locked && hold ? (
              <span
                className="ml-auto flex items-center gap-1 whitespace-nowrap text-muted-foreground text-xs"
                style={{ transform: `translateX(${drag.dx / 2}px)`, opacity: 1 + drag.dx / 160 }}
              >
                <ChevronLeft className="size-3.5" /> Desliza para cancelar
              </span>
            ) : (
              <span className="ml-auto whitespace-nowrap text-muted-foreground text-xs max-sm:hidden">
                {r.state === 'paused'
                  ? 'En pausa'
                  : remaining < 60
                    ? `Quedan ${Math.ceil(remaining)} s`
                    : 'Grabando'}
              </span>
            )}
          </>
        )}
      </div>
      {/* En móvil los controles bajan a su propia fila, alineados a la derecha. */}
      <div className="ml-auto flex items-center gap-2">
        {locked && (
          <>
            <MicPicker devices={r.devices} value={r.deviceId} onChange={r.setDeviceId} compact />
            {r.canPause && (r.state === 'recording' || r.state === 'paused') && (
              <Button
                variant="outline"
                size="icon"
                className="shrink-0 rounded-full"
                onClick={r.state === 'paused' ? r.resume : r.pause}
                aria-label={r.state === 'paused' ? 'Continuar grabando' : 'Pausar grabación'}
                title={r.state === 'paused' ? 'Continuar grabando' : 'Pausar y escuchar'}
              >
                {r.state === 'paused' ? <Mic /> : <Pause />}
              </Button>
            )}
          </>
        )}
        <Button
          size="icon"
          className="size-10 shrink-0 rounded-full"
          onClick={send}
          disabled={r.state === 'requesting'}
          aria-label="Enviar nota de voz"
        >
          {locked ? <Send /> : <Mic />}
        </Button>
      </div>
    </div>
  )
}

const BARS = 56

/** Onda en vivo tipo WhatsApp: el nivel se desplaza de derecha a izquierda (80 ms por barra). */
function Waveform({ level, active }: { level: number; active: boolean }) {
  const [bars, setBars] = useState<number[]>(() => Array<number>(BARS).fill(0))
  const latest = useRef(level)
  latest.current = level
  useEffect(() => {
    if (!active) return
    const id = setInterval(() => setBars((b) => [...b.slice(1), latest.current]), 80)
    return () => clearInterval(id)
  }, [active])
  return (
    <span
      className="flex h-6 min-w-0 flex-1 items-center justify-end gap-0.5 overflow-hidden"
      aria-hidden="true"
      data-level={Math.round(level * 100)}
    >
      {bars.map((v, i) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: barras de posición fija
          key={i}
          className="w-1 shrink-0 rounded-full bg-primary"
          style={{ height: `${Math.max(12, Math.round(v * 100))}%`, opacity: v > 0.04 ? 1 : 0.35 }}
        />
      ))}
    </span>
  )
}
