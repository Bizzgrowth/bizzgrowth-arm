import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { Dialog as DialogPrimitive } from 'radix-ui'
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { VideoPlayer } from '../video-player'
import {
  DEFAULT_ASPECT,
  domAspect,
  fitContain,
  flipFrame,
  prefersReducedMotion,
  REST_FRAME,
  slide,
  variantAspect,
  visibleRect,
  ZOOM_EASING,
  ZOOM_IN_MS,
  ZOOM_OUT_MS,
} from './geometry'
import { ProgressivePhoto } from './progressive-photo'
import { ThumbStrip } from './thumb-strip'
import type { LightboxProps } from './types'
import { useNeighborPreload } from './use-neighbor-preload'

export type { LightboxProps, LightboxVideo } from './types'

/** Cambios de foto más seguidos que esto = paso rápido (la nítida se pide con espera). */
const RAPID_NAV_MS = 450
const RAPID_DEFER_MS = 220

/** Lo que se anima en el zoom de entrada/salida: el marco de la foto o, en un video, su póster. */
const ACTIVE_MEDIA = '[data-active="true"] [data-lightbox-photo], [data-active="true"] img'

/**
 * Atajo para galerías: marca cada miniatura con `data-lightbox-index={i}` dentro de `ref` y el
 * visor hará zoom desde (y de vuelta a) la miniatura de la foto actual.
 */
export function useLightboxOrigins<T extends HTMLElement>(ref: RefObject<T | null>) {
  return useCallback(
    (i: number) => visibleRect(ref.current?.querySelector(`[data-lightbox-index="${i}"]`)),
    [ref],
  )
}

/**
 * Visor de fotos a pantalla completa:
 * - Se abre con zoom desde la miniatura pulsada y se cierra volviendo a la miniatura de la foto
 *   actual (FLIP: solo `transform` + `clip-path`); sin miniatura visible, fundido + escala.
 * - Cierra con Escape, clic en el fondo o el botón ×.
 * - Cambio de foto con deslizamiento + fundido según la dirección; flechas, teclado
 *   (← → Inicio Fin), arrastre/swipe en táctil y tira de miniaturas.
 * - Redes lentas: la foto actual se pinta al instante con la versión que ya hay en caché
 *   (difuminada) y va primero; la tira y la precarga de las vecinas esperan a que llegue.
 */
export function Lightbox({
  images,
  videos = [],
  thumbs,
  variants,
  title,
  notices,
  open,
  onOpenChange,
  index,
  onIndexChange,
  getOriginRect,
}: LightboxProps) {
  const count = images.length + videos.length
  const videoAt = (i: number) => (i >= images.length ? videos[i - images.length] : undefined)
  const [dir, setDir] = useState(1)
  const [closing, setClosing] = useState(false)
  const [stage, setStage] = useState<{ width: number; height: number } | null>(null)
  const [aspects, setAspects] = useState<Record<string, number>>({})
  // Última foto cuya versión nítida terminó de llegar (libera la tira y las vecinas).
  const [readySrc, setReadySrc] = useState<string | null>(null)
  // Paso rápido de fotos (teclado, flechas, tira): las de paso no piden su versión nítida.
  const [rapid, setRapid] = useState(false)
  const lastNavRef = useRef(Number.NEGATIVE_INFINITY)
  const markNav = useCallback(() => {
    const now = performance.now()
    setRapid(now - lastNavRef.current < RAPID_NAV_MS)
    lastNavRef.current = now
  }, [])
  // Callback ref: el contenido vive en un portal que se monta un render después.
  const [stageEl, setStageEl] = useState<HTMLDivElement | null>(null)
  const stripRef = useRef<HTMLDivElement>(null)
  const draggedRef = useRef(false)
  const openedAtRef = useRef(-1)

  const rememberAspect = useCallback((src: string, w: number, h: number) => {
    if (!w || !h) return
    setAspects((a) => (a[src] ? a : { ...a, [src]: w / h }))
  }, [])

  const go = useCallback(
    (delta: number) => {
      if (count < 2) return
      markNav()
      setDir(delta > 0 ? 1 : -1)
      onIndexChange((index + delta + count) % count)
    },
    [count, index, onIndexChange, markNav],
  )
  const goTo = useCallback(
    (i: number) => {
      if (i === index) return
      markNav()
      setDir(i > index ? 1 : -1)
      onIndexChange(i)
    },
    [index, onIndexChange, markNav],
  )

  /** Cierre animado (vuelve a la miniatura de la foto actual si está visible). */
  const requestClose = useCallback(() => {
    if (closing) return
    const img = stageEl?.querySelector<HTMLElement>(ACTIVE_MEDIA)
    const target = getOriginRect?.(index) ?? null
    setClosing(true)
    const finish = () => onOpenChange(false)
    if (!img || prefersReducedMotion() || typeof img.animate !== 'function') {
      globalThis.setTimeout(finish, prefersReducedMotion() ? 0 : 160)
      return
    }
    const to = img.getBoundingClientRect()
    const keyframes = target
      ? [REST_FRAME, flipFrame(target, to, 12)]
      : [
          { transform: 'scale(1)', opacity: 1 },
          { transform: 'scale(0.94)', opacity: 0 },
        ]
    const anim = img.animate(keyframes, {
      duration: target ? ZOOM_OUT_MS : 200,
      easing: target ? ZOOM_EASING : 'ease-in',
      fill: 'forwards',
    })
    anim.onfinish = finish
    anim.oncancel = finish
  }, [closing, getOriginRect, index, onOpenChange, stageEl])

  // Al abrirse: estado limpio.
  useEffect(() => {
    if (open) {
      setClosing(false)
      draggedRef.current = false
    } else {
      openedAtRef.current = -1
    }
  }, [open])

  // Mide el escenario (y vuelve a medir al redimensionar/rotar).
  useLayoutEffect(() => {
    if (!stageEl) {
      setStage(null)
      return
    }
    const measure = () => setStage({ width: stageEl.clientWidth, height: stageEl.clientHeight })
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(stageEl)
    return () => ro.disconnect()
  }, [stageEl])

  // Zoom de entrada desde la miniatura (una vez por apertura, cuando ya hay tamaño).
  useLayoutEffect(() => {
    if (!open || !stage || openedAtRef.current !== -1) return
    openedAtRef.current = index
    const img = stageEl?.querySelector<HTMLElement>(ACTIVE_MEDIA)
    const from = getOriginRect?.(index) ?? null
    if (!img || !from || prefersReducedMotion() || typeof img.animate !== 'function') return
    const to = img.getBoundingClientRect()
    if (to.width < 2) return
    img.animate([flipFrame(from, to, 12), REST_FRAME], {
      duration: ZOOM_IN_MS,
      easing: ZOOM_EASING,
    })
  }, [open, stage, stageEl, index, getOriginRect])

  // Teclado: ← → Inicio Fin (Escape lo gestiona el diálogo).
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') go(1)
      else if (e.key === 'ArrowLeft') go(-1)
      else if (e.key === 'Home') goTo(0)
      else if (e.key === 'End') goTo(count - 1)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, go, goTo, count])

  const currentVideo = videoAt(index)
  const current = currentVideo ? currentVideo.src : images[index]
  const currentReady = !!currentVideo || (!!current && readySrc === current)

  useNeighborPreload({
    enabled: open && currentReady,
    index,
    count,
    images,
    variants,
    stageWidth: stage?.width ?? 0,
    stageHeight: stage?.height ?? 0,
    onNaturalSize: rememberAspect,
  })

  // Mantiene visible la miniatura activa en la tira.
  useEffect(() => {
    if (!open) return
    const el = stripRef.current?.querySelector<HTMLElement>(`[data-strip-index="${index}"]`)
    el?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' })
  }, [open, index])

  const size =
    stage && current
      ? fitContain(
          currentVideo
            ? (currentVideo.aspect ?? 16 / 9)
            : (aspects[current] ??
                variantAspect(variants?.[current]) ??
                domAspect(current) ??
                DEFAULT_ASPECT),
          stage,
        )
      : null

  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(o) => (o ? onOpenChange(true) : requestClose())}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          data-closing={closing || undefined}
          className="anim-overlay fixed inset-0 z-50 bg-[oklch(0.12_0.015_264/0.94)] backdrop-blur-md transition-opacity duration-300 data-closing:opacity-0"
        />
        <DialogPrimitive.Content
          data-lightbox
          data-closing={closing || undefined}
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            e.preventDefault()
            ;(e.currentTarget as HTMLElement | null)?.focus()
          }}
          className="group/lightbox fixed inset-0 z-50 flex flex-col text-white outline-none"
        >
          <div className="flex items-center justify-between gap-3 p-3 transition-opacity duration-200 group-data-closing/lightbox:opacity-0 sm:p-4">
            <DialogPrimitive.Title className="flex min-w-0 items-baseline gap-3 font-medium text-sm">
              <span className="truncate">{title}</span>
              {/* Con una sola foto el contador «1 / 1» no aporta. */}
              {count > 1 && (
                <span
                  className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-white/75 text-xs tabular-nums"
                  aria-live="polite"
                >
                  {index + 1} / {count}
                </span>
              )}
              {current && notices?.[current] && (
                <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-white/85 text-xs">
                  {notices[current]}
                </span>
              )}
            </DialogPrimitive.Title>
            <button
              type="button"
              onClick={requestClose}
              className="grid size-10 shrink-0 place-items-center rounded-full bg-white/10 transition-[background-color,scale] duration-150 hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 active:scale-95"
              aria-label="Cerrar visor"
            >
              <X className="size-5" />
            </button>
          </div>

          {/* Escenario: clic en el fondo (fuera de la foto) cierra. */}
          {/* biome-ignore lint/a11y/useKeyWithClickEvents: Escape cierra el visor (teclado) */}
          {/* biome-ignore lint/a11y/noStaticElementInteractions: el fondo cierra al hacer clic */}
          <div
            ref={setStageEl}
            data-lightbox-stage
            className="relative min-h-0 flex-1 overflow-hidden"
            onClick={(e) => {
              if (draggedRef.current) {
                draggedRef.current = false
                return
              }
              const target = e.target as Element
              if (!(target instanceof HTMLImageElement) && !target.closest('[data-video-player]')) {
                requestClose()
              }
            }}
          >
            <AnimatePresence initial={false} custom={dir}>
              {current && size && (
                <m.div
                  key={current}
                  data-active={!closing || undefined}
                  custom={dir}
                  variants={slide}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  // En un video el arrastre es del reproductor (barra de progreso, doble toque).
                  drag={count > 1 && !closing && !currentVideo ? 'x' : false}
                  dragSnapToOrigin
                  dragElastic={0.5}
                  onDragStart={() => {
                    draggedRef.current = true
                  }}
                  onDragEnd={(_, info) => {
                    if (info.offset.x < -60 || info.velocity.x < -450) go(1)
                    else if (info.offset.x > 60 || info.velocity.x > 450) go(-1)
                    // El clic sintético posterior al arrastre no debe cerrar el visor.
                    globalThis.setTimeout(() => {
                      draggedRef.current = false
                    }, 0)
                  }}
                  className="absolute inset-0 flex touch-pan-y items-center justify-center"
                >
                  {currentVideo ? (
                    <div style={{ width: size.width, height: size.height }} className="shadow-2xl">
                      <VideoPlayer
                        src={currentVideo.src}
                        hlsSrc={currentVideo.hls}
                        poster={currentVideo.poster}
                        posterVariants={currentVideo.posterVariants}
                        posterSizes={`${Math.ceil(size.width)}px`}
                        title={`${title} — video ${index - images.length + 1}`}
                        fill
                        autoPlay
                        className="size-full"
                      />
                    </div>
                  ) : (
                    <ProgressivePhoto
                      src={current}
                      variants={variants?.[current]}
                      thumb={thumbs?.[current]}
                      width={size.width}
                      height={size.height}
                      alt={count > 1 ? `${title} — foto ${index + 1} de ${count}` : title}
                      onReady={setReadySrc}
                      onNaturalSize={rememberAspect}
                      // Ya precargada (proporción conocida) → sin espera.
                      deferMs={rapid && !aspects[current] ? RAPID_DEFER_MS : 0}
                    />
                  )}
                </m.div>
              )}
            </AnimatePresence>
            {count > 1 && (
              <>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    go(-1)
                  }}
                  className="absolute top-1/2 left-3 hidden size-11 -translate-y-1/2 place-items-center rounded-full bg-white/10 backdrop-blur-md transition-[background-color,opacity,scale] duration-150 hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 active:scale-95 group-data-closing/lightbox:opacity-0 sm:grid"
                  aria-label={videos.length ? 'Anterior' : 'Foto anterior'}
                >
                  <ChevronLeft className="size-6" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    go(1)
                  }}
                  className="absolute top-1/2 right-3 hidden size-11 -translate-y-1/2 place-items-center rounded-full bg-white/10 backdrop-blur-md transition-[background-color,opacity,scale] duration-150 hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 active:scale-95 group-data-closing/lightbox:opacity-0 sm:grid"
                  aria-label={videos.length ? 'Siguiente' : 'Foto siguiente'}
                >
                  <ChevronRight className="size-6" />
                </button>
              </>
            )}
          </div>

          {count > 1 && (
            <ThumbStrip
              stripRef={stripRef}
              images={images}
              videos={videos}
              thumbs={thumbs}
              variants={variants}
              index={index}
              ready={currentReady}
              onSelect={goTo}
            />
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
