import { Mic, Pause, Play, RotateCcw, RotateCw } from 'lucide-react'
import { type KeyboardEvent, useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import { clock } from './format'

/*
 * Reproductor de audios y notas de voz de la Bandeja, al estilo de WhatsApp: reproducir/
 * pausar, forma de onda que se puede tocar o arrastrar para adelantar/atrasar (también ←/→ de a
 * 5 s y los botones ±5 s), tiempo, y velocidad 0,25×–2× (botón que rota, como en WhatsApp).
 * Solo suena UN audio a la vez. Se carga diferido (chunk aparte) desde `voice-message.tsx`.
 */

export const SPEEDS = [1, 1.25, 1.5, 2, 0.25, 0.5] as const
const STEP_S = 5
const BARS = 40
const PLAYING_EVENT = 'inbox-audio-playing'

const speedLabel = (s: number) => `${String(s).replace('.', ',')}×`

/** Barras a mostrar (la onda guardada o una neutra mientras el servicio `media` la calcula). */
function bars(wave: readonly number[] | null | undefined): number[] {
  if (!wave?.length) return Array.from({ length: BARS }, (_, i) => 30 + ((i * 37) % 40))
  return Array.from({ length: BARS }, (_, i) => wave[Math.floor((i / BARS) * wave.length)] ?? 0)
}

export interface AudioPlayerProps {
  src: string
  durationMs?: number | null
  waveform?: readonly number[] | null
  voice?: boolean
  /** Burbuja propia (fondo de color): colores invertidos. */
  mine?: boolean
}

export default function AudioPlayer({ src, durationMs, waveform, voice, mine }: AudioPlayerProps) {
  const audio = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState((durationMs ?? 0) / 1000)
  const [speed, setSpeed] = useState<number>(1)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const el = audio.current
    const onOther = (e: Event) => {
      if ((e as CustomEvent<HTMLAudioElement>).detail !== el) el?.pause()
    }
    window.addEventListener(PLAYING_EVENT, onOther)
    return () => window.removeEventListener(PLAYING_EVENT, onOther)
  }, [])

  const toggle = () => {
    const el = audio.current
    if (!el) return
    if (!playing) {
      window.dispatchEvent(new CustomEvent(PLAYING_EVENT, { detail: el }))
      el.playbackRate = speed
      void el.play().catch(() => setFailed(true))
    } else el.pause()
  }
  const seek = (seconds: number) => {
    const el = audio.current
    if (!el) return
    const max = Number.isFinite(el.duration) ? el.duration : duration
    el.currentTime = Math.min(Math.max(0, seconds), max || 0)
    setTime(el.currentTime)
  }
  const cycleSpeed = () => {
    const next = SPEEDS[(SPEEDS.indexOf(speed as (typeof SPEEDS)[number]) + 1) % SPEEDS.length] ?? 1
    setSpeed(next)
    if (audio.current) audio.current.playbackRate = next
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowRight') seek(time + STEP_S)
    else if (e.key === 'ArrowLeft') seek(time - STEP_S)
    else return
    e.preventDefault()
  }

  const progress = duration > 0 ? Math.min(1, time / duration) : 0
  const tone = mine ? 'bg-primary-foreground' : 'bg-primary'
  const rest = mine ? 'bg-primary-foreground/35' : 'bg-muted-foreground/35'
  const level = bars(waveform)

  return (
    <div
      className="flex w-72 max-w-full min-w-0 items-center gap-2 py-0.5"
      data-testid="audio-player"
    >
      {/* biome-ignore lint/a11y/useMediaCaption: nota de voz del cliente; la transcripción va aparte */}
      <audio
        ref={audio}
        src={src}
        preload="metadata"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration
          if (Number.isFinite(d) && d > 0) setDuration(d)
        }}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false)
          setTime(0)
        }}
        onError={() => setFailed(true)}
      />
      <button
        type="button"
        onClick={toggle}
        disabled={failed}
        aria-label={playing ? 'Pausar' : 'Reproducir'}
        className={cn(
          'grid size-9 shrink-0 place-items-center rounded-full transition active:scale-95 disabled:opacity-50',
          mine
            ? 'bg-primary-foreground/15 hover:bg-primary-foreground/25'
            : 'bg-primary/10 text-primary hover:bg-primary/15',
        )}
      >
        {playing ? (
          <Pause className="size-4 fill-current" />
        ) : (
          <Play className="ml-0.5 size-4 fill-current" />
        )}
      </button>
      <div className="grid min-w-0 flex-1 gap-1">
        <div
          role="slider"
          tabIndex={0}
          aria-label="Posición del audio"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(time)}
          aria-valuetext={`${clock(time)} de ${clock(duration)}`}
          onKeyDown={onKey}
          onPointerDown={(e) => {
            const box = e.currentTarget.getBoundingClientRect()
            const at = (x: number) => ((x - box.left) / box.width) * duration
            seek(at(e.clientX))
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={(e) => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
            const box = e.currentTarget.getBoundingClientRect()
            seek(((e.clientX - box.left) / box.width) * duration)
          }}
          className="flex h-7 cursor-pointer touch-none items-center gap-0.5 rounded outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          {level.map((v, i) => (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: barras fijas de la onda
              key={i}
              className={cn(
                'flex-1 rounded-full transition-colors',
                i / BARS < progress ? tone : rest,
              )}
              style={{ height: `${Math.max(12, v)}%` }}
            />
          ))}
        </div>
        <div
          className={cn(
            'flex items-center gap-1 text-[0.6875rem] tabular-nums',
            mine ? 'text-primary-foreground/80' : 'text-muted-foreground',
          )}
        >
          <span>
            {failed ? 'No se pudo reproducir' : clock(playing || time > 0 ? time : duration)}
          </span>
          <span className="ml-auto flex items-center gap-0.5">
            <SmallButton label="Atrasar 5 segundos" onClick={() => seek(time - STEP_S)}>
              <RotateCcw className="size-3.5" />
            </SmallButton>
            <SmallButton label="Adelantar 5 segundos" onClick={() => seek(time + STEP_S)}>
              <RotateCw className="size-3.5" />
            </SmallButton>
            <button
              type="button"
              onClick={cycleSpeed}
              aria-label={`Velocidad ${speedLabel(speed)}. Cambiar velocidad`}
              className={cn(
                'min-w-9 rounded-full px-1.5 py-0.5 font-semibold transition',
                mine
                  ? 'bg-primary-foreground/15 hover:bg-primary-foreground/25'
                  : 'bg-muted hover:bg-accent',
              )}
            >
              {speedLabel(speed)}
            </button>
          </span>
        </div>
      </div>
      {voice && (
        <Mic
          className={cn('size-4 shrink-0', mine ? 'text-primary-foreground/70' : 'text-primary/70')}
          aria-label="Nota de voz"
        />
      )}
    </div>
  )
}

function SmallButton({
  label,
  onClick,
  children,
}: {
  label: string
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="grid size-6 place-items-center rounded-full transition hover:bg-black/5 dark:hover:bg-white/10"
    >
      {children}
    </button>
  )
}
