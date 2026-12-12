import {
  Gauge,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { type KeyboardEvent, type PointerEvent, useEffect, useRef } from 'react'
import { cn } from '@/lib/utils'
import { formatTime, PLAYBACK_RATES, rateLabel, spokenTime } from './format'

/* Barra inferior del reproductor: progreso, reproducir, volumen, tiempo, velocidad, PiP y
 * pantalla completa. El estado vive en `video-player.tsx`; aquí solo se pinta y se maneja la
 * interacción con la barra de progreso y los deslizadores. */

const ctrlButton =
  'grid size-9 shrink-0 place-items-center rounded-full text-white/90 outline-none transition-[background-color,scale] duration-150 hover:bg-white/15 hover:text-white focus-visible:ring-2 focus-visible:ring-white/80 active:scale-95 motion-reduce:transition-none sm:size-10'

export interface PlayerControlsProps {
  /** Controles visibles y el video ya empezó (si no, quedan transparentes y sin foco). */
  active: boolean
  duration: number
  shown: number
  progress: number
  bufferedFraction: number
  scrub: number | null
  setScrub: (t: number | null) => void
  hover: { x: number; time: number } | null
  setHover: (h: { x: number; time: number } | null) => void
  seekTo: (t: number) => void
  seekBy: (delta: number) => void
  reveal: () => void
  paused: boolean
  toggle: () => void
  volume: number
  muted: boolean
  setVolume: (v: number) => void
  toggleMute: () => void
  menuId: string
  menuOpen: boolean
  setMenuOpen: (fn: (open: boolean) => boolean) => void
  rate: number
  changeRate: (r: number) => void
  closeMenu: () => void
  pipSupported: boolean
  pip: boolean
  togglePip: () => Promise<void>
  fullscreen: boolean
  toggleFullscreen: () => Promise<void>
}

export function PlayerControls({
  active,
  duration,
  shown,
  progress,
  bufferedFraction,
  scrub,
  setScrub,
  hover,
  setHover,
  seekTo,
  seekBy,
  reveal,
  paused,
  toggle,
  volume,
  muted,
  setVolume,
  toggleMute,
  menuId,
  menuOpen,
  setMenuOpen,
  rate,
  changeRate,
  closeMenu,
  pipSupported,
  pip,
  togglePip,
  fullscreen,
  toggleFullscreen,
}: PlayerControlsProps) {
  const barRef = useRef<HTMLDivElement>(null)

  // ------------------------------------------------------------------ barra de progreso
  const fractionAt = (clientX: number) => {
    const r = barRef.current?.getBoundingClientRect()
    if (!r || r.width === 0) return 0
    return Math.max(0, Math.min(1, (clientX - r.left) / r.width))
  }
  const onBarDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!duration) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const t = fractionAt(e.clientX) * duration
    setScrub(t)
    seekTo(t)
  }
  const onBarMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!duration) return
    const f = fractionAt(e.clientX)
    const r = barRef.current?.getBoundingClientRect()
    if (e.pointerType === 'mouse' && r) setHover({ x: f * r.width, time: f * duration })
    if (scrub !== null) {
      setScrub(f * duration)
      seekTo(f * duration)
    }
  }
  const onBarUp = (e: PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    setScrub(null)
  }
  const onBarKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 10 : 5
    let handled = true
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') seekBy(-step)
    else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') seekBy(step)
    else if (e.key === 'PageDown') seekBy(-30)
    else if (e.key === 'PageUp') seekBy(30)
    else if (e.key === 'Home') seekTo(0)
    else if (e.key === 'End') seekTo(duration)
    else handled = false
    if (handled) {
      e.preventDefault()
      e.stopPropagation()
      reveal()
    }
  }

  const VolumeIcon = muted || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2

  return (
    <div
      className={cn(
        'absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/80 via-black/40 to-transparent px-2 pt-10 pb-1.5 transition-opacity duration-300 motion-reduce:transition-none sm:px-3 sm:pb-2',
        active ? 'opacity-100' : 'pointer-events-none opacity-0',
      )}
    >
      {/* Barra de progreso con buffer y vista previa del tiempo */}
      <div
        ref={barRef}
        role="slider"
        tabIndex={active ? 0 : -1}
        aria-label="Posición del video"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration) || 0}
        aria-valuenow={Math.round(shown)}
        aria-valuetext={`${spokenTime(shown)} de ${spokenTime(duration)}`}
        onPointerDown={onBarDown}
        onPointerMove={onBarMove}
        onPointerUp={onBarUp}
        onPointerCancel={onBarUp}
        onPointerLeave={() => setHover(null)}
        onKeyDown={onBarKey}
        className="group/bar relative flex h-5 cursor-pointer touch-none items-center outline-none focus-visible:[&>div]:ring-2 focus-visible:[&>div]:ring-white/80"
      >
        <div className="relative h-1 w-full overflow-hidden rounded-full bg-white/25 transition-[height] duration-150 group-hover/bar:h-1.5 motion-reduce:transition-none">
          <div
            className="absolute inset-0 origin-left bg-white/40"
            style={{ transform: `scaleX(${bufferedFraction})` }}
          />
          <div
            className="absolute inset-0 origin-left bg-primary"
            style={{ transform: `scaleX(${progress})` }}
          />
        </div>
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-md transition-[scale] duration-150 motion-reduce:transition-none',
            scrub !== null
              ? 'scale-110'
              : 'scale-0 group-hover/bar:scale-100 group-focus-visible/bar:scale-100',
          )}
          style={{ left: `${progress * 100}%` }}
        />
        {hover && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute bottom-6 -translate-x-1/2 rounded-md bg-black/80 px-1.5 py-0.5 font-medium text-[0.7rem] tabular-nums"
            style={{ left: hover.x }}
          >
            {formatTime(hover.time)}
          </span>
        )}
      </div>

      <div className="flex items-center gap-0.5 sm:gap-1">
        <button
          type="button"
          onClick={toggle}
          className={ctrlButton}
          aria-label={paused ? 'Reproducir' : 'Pausar'}
        >
          {paused ? (
            <Play className="size-5 fill-current" aria-hidden="true" />
          ) : (
            <Pause className="size-5 fill-current" aria-hidden="true" />
          )}
        </button>

        <div className="group/vol flex items-center">
          <button
            type="button"
            onClick={toggleMute}
            className={ctrlButton}
            aria-label={muted || volume === 0 ? 'Activar sonido' : 'Silenciar'}
          >
            <VolumeIcon className="size-5" aria-hidden="true" />
          </button>
          {/* Volumen: en táctil lo maneja el teléfono (botones físicos). */}
          <div className="hidden w-0 overflow-hidden transition-[width] duration-200 group-focus-within/vol:w-20 group-hover/vol:w-20 motion-reduce:transition-none [@media(pointer:fine)]:block">
            <VolumeSlider value={muted ? 0 : volume} onChange={setVolume} />
          </div>
        </div>

        <span className="ml-1 font-medium text-white/90 text-xs tabular-nums sm:text-[0.8rem]">
          {formatTime(shown)} <span className="text-white/55">/ {formatTime(duration)}</span>
        </span>

        <div className="ml-auto flex items-center gap-0.5 sm:gap-1">
          <div className="relative" data-menu={menuId}>
            <button
              type="button"
              onClick={() => setMenuOpen((o) => !o)}
              className={cn(ctrlButton, 'w-auto gap-1 px-2 sm:w-auto')}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-controls={menuOpen ? `${menuId}-menu` : undefined}
              aria-label={`Velocidad: ${rateLabel(rate)}`}
            >
              <Gauge className="size-5" aria-hidden="true" />
              {rate !== 1 && (
                <span className="font-semibold text-xs tabular-nums">{rateLabel(rate)}</span>
              )}
            </button>
            {menuOpen && (
              <RateMenu
                id={`${menuId}-menu`}
                value={rate}
                onSelect={changeRate}
                onClose={closeMenu}
              />
            )}
          </div>
          {pipSupported && (
            <button
              type="button"
              onClick={() => void togglePip()}
              className={ctrlButton}
              aria-label={pip ? 'Salir de imagen en imagen' : 'Imagen en imagen'}
              aria-pressed={pip}
            >
              <PictureInPicture2 className="size-5" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            className={ctrlButton}
            aria-label={fullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'}
          >
            {fullscreen ? (
              <Minimize className="size-5" aria-hidden="true" />
            ) : (
              <Maximize className="size-5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
    </div>
  )
}

function VolumeSlider({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const at = (x: number) => {
    const r = ref.current?.getBoundingClientRect()
    return r?.width ? Math.max(0, Math.min(1, (x - r.left) / r.width)) : value
  }
  return (
    <div
      ref={ref}
      role="slider"
      tabIndex={0}
      aria-label="Volumen"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)}
      aria-valuetext={`${Math.round(value * 100)} %`}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        onChange(at(e.clientX))
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) onChange(at(e.clientX))
      }}
      onKeyDown={(e) => {
        let handled = true
        if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') onChange(value - 0.1)
        else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') onChange(value + 0.1)
        else if (e.key === 'Home') onChange(0)
        else if (e.key === 'End') onChange(1)
        else handled = false
        if (handled) {
          e.preventDefault()
          e.stopPropagation()
        }
      }}
      className="relative mx-2 flex h-8 w-16 cursor-pointer touch-none items-center outline-none focus-visible:[&>span]:ring-2 focus-visible:[&>span]:ring-white/80"
    >
      <span className="relative h-1 w-full overflow-hidden rounded-full bg-white/25">
        <span
          className="absolute inset-0 origin-left bg-white"
          style={{ transform: `scaleX(${value})` }}
        />
      </span>
    </div>
  )
}

function RateMenu({
  id,
  value,
  onSelect,
  onClose,
}: {
  id: string
  value: number
  onSelect: (r: number) => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus()
  }, [])
  const move = (delta: number) => {
    const items = [...(ref.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [])]
    const i = items.indexOf(document.activeElement as HTMLElement)
    items[(i + delta + items.length) % items.length]?.focus()
  }
  return (
    <div
      ref={ref}
      id={id}
      role="menu"
      aria-label="Velocidad de reproducción"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose()
        else if (e.key === 'ArrowDown') move(1)
        else if (e.key === 'ArrowUp') move(-1)
        else return
        e.preventDefault()
        e.stopPropagation()
      }}
      className="anim-pop absolute right-0 bottom-12 z-20 grid min-w-32 gap-0.5 rounded-xl bg-black/85 p-1.5 shadow-2xl ring-1 ring-white/15 backdrop-blur-md"
    >
      {PLAYBACK_RATES.map((r) => (
        <button
          key={r}
          type="button"
          role="menuitemradio"
          aria-checked={r === value}
          tabIndex={r === value ? 0 : -1}
          onClick={() => onSelect(r)}
          className={cn(
            'flex items-center justify-between gap-3 rounded-lg px-3 py-1.5 text-left text-sm outline-none transition-colors hover:bg-white/15 focus-visible:bg-white/15',
            r === value && 'font-semibold text-primary-foreground',
          )}
        >
          {rateLabel(r)}
          {r === value && <span className="size-1.5 rounded-full bg-primary" aria-hidden="true" />}
        </button>
      ))}
    </div>
  )
}
