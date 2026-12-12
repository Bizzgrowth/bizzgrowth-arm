import {
  type KeyboardEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import { cn } from '@/lib/utils'
import { useAdaptiveSource } from './adaptive-source'
import { PlayerControls } from './controls'
import { bufferedEnd } from './format'
import { CenterOverlay, SeekHintOverlay } from './overlays'
import { VideoPoster } from './poster'
import type { VideoPlayerProps } from './types'
import { useFullscreenPip } from './use-fullscreen-pip'
import { usePlayerSound } from './use-player-sound'

/*
 * Reproductor de video propio (sin controles nativos del navegador): mismo lenguaje visual que
 * el resto de la interfaz, accesible por teclado y lector de pantalla, y cómodo en móvil.
 *  - Ratón: clic = reproducir/pausar, doble clic = pantalla completa, barra con vista previa
 *    del tiempo al pasar. Los controles se ocultan a los 2,5 s sin movimiento.
 *  - Táctil: toque = mostrar/ocultar controles, doble toque a un lado = ±10 s.
 *  - Teclado (con el foco en el reproductor): Espacio/K, ←/→ ±5 s, J/L ±10 s, ↑/↓ volumen,
 *    M silencio, F pantalla completa, P imagen en imagen, Inicio/Fin, 0–9 = 0–90 %.
 *  - Respeta `prefers-reduced-motion` (sin transiciones ni destellos).
 * Se carga diferido (index.tsx): no pesa en el bundle inicial. Con `hlsSrc` reproduce el video
 * adaptativo (HLS nativo en Safari, `hls.js` diferido en el resto; ver `adaptive-source.ts`).
 * Partes: barra de controles (`controls.tsx`), capas (`overlays.tsx`), volumen
 * (`use-player-sound.ts`) y pantalla completa / imagen en imagen (`use-fullscreen-pip.ts`).
 */

const HIDE_AFTER_MS = 2500

export default function VideoPlayer({
  src,
  hlsSrc,
  poster,
  posterVariants,
  posterSizes,
  title,
  autoPlay = false,
  className,
  aspectRatio = 16 / 9,
  fill = false,
  onPlay,
}: VideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const tapRef = useRef<{ at: number; x: number; timer: ReturnType<typeof setTimeout> | null }>({
    at: 0,
    x: 0,
    timer: null,
  })
  const menuId = useId()
  const source = useAdaptiveSource({ videoRef, src, hlsSrc })
  const hasPoster = !!poster || (posterVariants?.length ?? 0) > 0

  const [paused, setPaused] = useState(true)
  const [started, setStarted] = useState(false)
  const [current, setCurrent] = useState(0)
  const [duration, setDuration] = useState(0)
  const [buffered, setBuffered] = useState(0)
  const [rate, setRate] = useState(1)
  const [waiting, setWaiting] = useState(false)
  const [failed, setFailed] = useState(false)
  const [controls, setControls] = useState(true)
  const [scrub, setScrub] = useState<number | null>(null)
  const [hover, setHover] = useState<{ x: number; time: number } | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [seekHint, setSeekHint] = useState<{ side: 'left' | 'right'; key: number } | null>(null)

  // ------------------------------------------------------------------ controles visibles
  const clearHide = useCallback(() => {
    if (hideTimer.current) clearTimeout(hideTimer.current)
    hideTimer.current = null
  }, [])
  const scheduleHide = useCallback(() => {
    clearHide()
    hideTimer.current = setTimeout(() => {
      const v = videoRef.current
      const focusInside = rootRef.current?.matches(':focus-within:has(:focus-visible)')
      if (v && !v.paused && !focusInside) setControls(false)
    }, HIDE_AFTER_MS)
  }, [clearHide])
  const reveal = useCallback(() => {
    setControls(true)
    scheduleHide()
  }, [scheduleHide])

  useEffect(() => clearHide, [clearHide])
  useEffect(() => {
    if (paused || menuOpen || scrub !== null) {
      clearHide()
      setControls(true)
    } else scheduleHide()
  }, [paused, menuOpen, scrub, clearHide, scheduleHide])

  // ------------------------------------------------------------------ sincronía con <video>
  const { volume, muted, setVolume, toggleMute } = usePlayerSound(videoRef)

  // Tiempo fluido mientras reproduce (timeupdate solo llega ~4 veces por segundo).
  useEffect(() => {
    if (paused) return
    let raf = 0
    const tick = () => {
      const v = videoRef.current
      if (v) setCurrent(v.currentTime)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [paused])

  const { fullscreen, pip, pipSupported, toggleFullscreen, togglePip } = useFullscreenPip(
    videoRef,
    rootRef,
  )

  // Un nuevo archivo reinicia el estado.
  // biome-ignore lint/correctness/useExhaustiveDependencies: depende solo de `src`
  useEffect(() => {
    setStarted(false)
    setCurrent(0)
    setDuration(0)
    setBuffered(0)
    setFailed(false)
    setPaused(true)
  }, [src])

  // ------------------------------------------------------------------ acciones
  const { ensure, isReady } = source
  const play = useCallback(async () => {
    if (!videoRef.current) return
    try {
      // HLS con hls.js: se descarga y conecta recién ahora (primer "reproducir"). Si ya está
      // listo, `play()` sale en el mismo gesto del usuario (sin esperas).
      if (!isReady()) await ensure()
      await videoRef.current?.play()
    } catch {
      // Bloqueado por el navegador (autoplay con sonido) o cancelado: queda en pausa.
    }
  }, [ensure, isReady])

  // Reproducción automática (visor) cuando la fuente la pone hls.js: el atributo `autoPlay` no
  // sirve porque el `<video>` aún no tiene fuente.
  // biome-ignore lint/correctness/useExhaustiveDependencies: solo al montar / cambiar de video
  useEffect(() => {
    if (autoPlay && source.mode === 'hlsjs') void play()
  }, [src, hlsSrc])
  const toggle = useCallback(() => {
    const v = videoRef.current
    if (!v) return
    if (v.paused || v.ended) void play()
    else v.pause()
  }, [play])
  const seekTo = useCallback((t: number) => {
    const v = videoRef.current
    if (!v || !Number.isFinite(v.duration)) return
    const next = Math.max(0, Math.min(v.duration, t))
    v.currentTime = next
    setCurrent(next)
  }, [])
  const seekBy = useCallback(
    (delta: number) => {
      const v = videoRef.current
      if (v) seekTo(v.currentTime + delta)
    },
    [seekTo],
  )
  const changeRate = (r: number) => {
    const v = videoRef.current
    if (v) v.playbackRate = r
    setRate(r)
    setMenuOpen(false)
  }
  const retry = () => {
    setFailed(false)
    source.reset()
    if (source.mode === 'hlsjs') void play()
  }

  // ------------------------------------------------------------------ teclado
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return
    const target = e.target as HTMLElement
    // Los botones y menús conservan Espacio/Enter; los deslizadores manejan sus flechas.
    if (target.closest('[role="menu"]')) return
    const onButton = target.tagName === 'BUTTON'
    const k = e.key
    let handled = true
    if ((k === ' ' && !onButton) || k === 'k' || k === 'K') toggle()
    else if (k === 'ArrowLeft' && !target.closest('[role="slider"]')) seekBy(-5)
    else if (k === 'ArrowRight' && !target.closest('[role="slider"]')) seekBy(5)
    else if (k === 'j' || k === 'J') seekBy(-10)
    else if (k === 'l' || k === 'L') seekBy(10)
    else if (k === 'ArrowUp' && !target.closest('[role="slider"]')) setVolume(volume + 0.1)
    else if (k === 'ArrowDown' && !target.closest('[role="slider"]')) setVolume(volume - 0.1)
    else if (k === 'm' || k === 'M') toggleMute()
    else if (k === 'f' || k === 'F') void toggleFullscreen()
    else if ((k === 'p' || k === 'P') && pipSupported) void togglePip()
    else if (k === 'Home' && !target.closest('[role="slider"]')) seekTo(0)
    else if (k === 'End' && !target.closest('[role="slider"]')) seekTo(duration)
    else if (/^[0-9]$/.test(k)) seekTo((Number(k) / 10) * duration)
    else handled = false
    if (handled) {
      e.preventDefault()
      // No llega al visor (lightbox), que también escucha las flechas.
      e.stopPropagation()
      reveal()
    }
  }

  // ------------------------------------------------------------------ superficie (clic/toque)
  const onSurfaceUp = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    if (e.pointerType !== 'touch') {
      toggle()
      return
    }
    const now = performance.now()
    const tap = tapRef.current
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left
    if (now - tap.at < 300 && Math.abs(x - tap.x) < 80 && started) {
      if (tap.timer) clearTimeout(tap.timer)
      tap.timer = null
      tap.at = 0
      const side = x < rect.width / 2 ? 'left' : 'right'
      seekBy(side === 'left' ? -10 : 10)
      setSeekHint({ side, key: now })
      reveal()
      return
    }
    tap.at = now
    tap.x = x
    if (tap.timer) clearTimeout(tap.timer)
    tap.timer = setTimeout(() => {
      tap.timer = null
      if (!started || videoRef.current?.paused) {
        toggle()
        return
      }
      setControls((c) => {
        if (!c) scheduleHide()
        return !c
      })
    }, 260)
  }

  useEffect(() => {
    if (!seekHint) return
    const t = setTimeout(() => setSeekHint(null), 650)
    return () => clearTimeout(t)
  }, [seekHint])

  // Menú de velocidad: Escape o clic fuera lo cierran.
  useEffect(() => {
    if (!menuOpen) return
    const onDown = (e: globalThis.PointerEvent) => {
      if (!(e.target as Element).closest(`[data-menu="${menuId}"]`)) setMenuOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [menuOpen, menuId])

  const shown = scrub ?? current
  const progress = duration ? shown / duration : 0
  const bufferedFraction = duration ? Math.min(1, buffered / duration) : 0
  const controlsVisible = controls || paused || !started || failed

  return (
    // biome-ignore lint/a11y/useSemanticElements: región del reproductor (foco para el teclado)
    <div
      ref={rootRef}
      role="region"
      aria-label={`Reproductor: ${title}`}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: atajos de teclado del reproductor
      tabIndex={0}
      data-video-player
      data-controls={controlsVisible || undefined}
      onKeyDown={onKeyDown}
      onPointerMove={(e) => {
        if (e.pointerType === 'mouse') reveal()
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === 'mouse' && !paused) setControls(false)
        setHover(null)
      }}
      className={cn(
        'group/player relative isolate overflow-hidden bg-black text-white outline-none focus-visible:ring-[3px] focus-visible:ring-ring/60',
        fullscreen ? 'rounded-none' : 'rounded-xl',
        !controlsVisible && 'cursor-none',
        className,
      )}
      style={fill || fullscreen ? undefined : { aspectRatio: String(aspectRatio) }}
    >
      {/* biome-ignore lint/a11y/useMediaCaption: videos del inmueble sin pista de texto */}
      <video
        ref={videoRef}
        src={source.videoSrc}
        autoPlay={autoPlay && source.mode !== 'hlsjs'}
        playsInline
        // Con póster no se descarga nada hasta reproducir: en conexiones lentas los videos
        // (varios MB) no compiten con fotos, mapa y código de la página.
        preload={hasPoster ? 'none' : 'metadata'}
        className="absolute inset-0 size-full object-contain"
        onPlay={() => {
          setPaused(false)
          setStarted(true)
          onPlay?.()
        }}
        onPause={() => setPaused(true)}
        onEnded={() => {
          setPaused(true)
          setControls(true)
        }}
        onTimeUpdate={(e) => {
          setCurrent(e.currentTarget.currentTime)
          setBuffered(bufferedEnd(e.currentTarget.buffered, e.currentTarget.currentTime))
        }}
        onProgress={(e) =>
          setBuffered(bufferedEnd(e.currentTarget.buffered, e.currentTarget.currentTime))
        }
        onLoadedMetadata={(e) => {
          setDuration(e.currentTarget.duration)
          e.currentTarget.playbackRate = rate
        }}
        onDurationChange={(e) => setDuration(e.currentTarget.duration)}
        onWaiting={() => setWaiting(true)}
        onPlaying={() => setWaiting(false)}
        onCanPlay={() => setWaiting(false)}
        onSeeked={() => setWaiting(false)}
        onError={() => {
          // HLS nativo con problemas: se pasa al MP4 en lugar de mostrar el error.
          if (!source.onMediaError()) setFailed(true)
        }}
      />
      {/* Póster adaptable (versión liviana en pantallas chicas) hasta que empieza a reproducir. */}
      {!started && (
        <VideoPoster poster={poster} posterVariants={posterVariants} posterSizes={posterSizes} />
      )}

      {/* Superficie: clic/toque (debajo de los controles). */}
      <div
        aria-hidden="true"
        className="absolute inset-0"
        onPointerUp={onSurfaceUp}
        onDoubleClick={(e) => {
          if ((e.nativeEvent as globalThis.PointerEvent).pointerType !== 'touch')
            void toggleFullscreen()
        }}
      />

      {/* Indicador de doble toque (±10 s). */}
      {seekHint && <SeekHintOverlay key={seekHint.key} side={seekHint.side} />}

      {/* Botón central (en pausa) y carga. */}
      <CenterOverlay
        failed={failed}
        paused={paused}
        waiting={waiting}
        title={title}
        onRetry={retry}
        onToggle={toggle}
      />

      {/* Controles */}
      <PlayerControls
        active={controlsVisible && started}
        duration={duration}
        shown={shown}
        progress={progress}
        bufferedFraction={bufferedFraction}
        scrub={scrub}
        setScrub={setScrub}
        hover={hover}
        setHover={setHover}
        seekTo={seekTo}
        seekBy={seekBy}
        reveal={reveal}
        paused={paused}
        toggle={toggle}
        volume={volume}
        muted={muted}
        setVolume={setVolume}
        toggleMute={toggleMute}
        menuId={menuId}
        menuOpen={menuOpen}
        setMenuOpen={setMenuOpen}
        rate={rate}
        changeRate={changeRate}
        closeMenu={() => setMenuOpen(false)}
        pipSupported={pipSupported}
        pip={pip}
        togglePip={togglePip}
        fullscreen={fullscreen}
        toggleFullscreen={toggleFullscreen}
      />
    </div>
  )
}
