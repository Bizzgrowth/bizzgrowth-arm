import type { CardPhoto } from '@inmobiliaria/contracts'
import { type CSSProperties, memo, useEffect, useRef, useState } from 'react'
import { srcSetOf } from '@/lib/responsive-image'
import { cn } from '@/lib/utils'
import { animate } from './animate'
import { PhotoBars } from './photo-bars'
import { PHOTO_SWIPE } from './photo-swipe'
import { PHOTO_CYCLE_TIMING, usePhotoCycle } from './use-photo-cycle'
import { type PhotoDrag, type PhotoInputMode, usePhotoGestures } from './use-photo-gestures'

/*
 * Ciclo de fotos de las tarjetas de propiedades (portal y panel). Va ENCIMA de la portada
 * que ya pinta la tarjeta (la LCP, su zoom al pasar el ratón y el HTML pre-renderizado no
 * cambian): mientras nadie interactúa es un `div` vacío. Al activarse monta capas `<img>`
 * apiladas (solo opacidad y transform), de a una por delante, y no muestra ninguna que no esté
 * decodificada (`img.decode()`). Fotos extra decorativas (`alt=""`, todo `aria-hidden`).
 * La tarjeta marca su raíz con `data-photo-card` (ahí van los oyentes) y, si admite deslizar,
 * `touch-action: pan-y` (clase `touch-pan-y`).
 */

/**
 * Acercamiento lento (Ken Burns) de la foto visible mientras pasan solas: 4 % en los 2,4 s que se
 * ve (≈1,7 %/s, como el Ken Burns clásico); 6 % (≈2,5 %/s) ya se lee como zoom y no como deriva.
 */
const KEN_BURNS_SCALE = 1.04

export interface CyclerCover {
  src: string
  srcSet?: string
}

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const q = window.matchMedia('(prefers-reduced-motion: reduce)')
    setReduced(q.matches)
    const on = () => setReduced(q.matches)
    q.addEventListener?.('change', on)
    return () => q.removeEventListener?.('change', on)
  }, [])
  return reduced
}

interface LayerLook {
  opacity: number
  z: number
  x: number
  transition: string
}

/** Opacidad, orden y desplazamiento de cada capa (ver el diagrama de `use-photo-cycle`). */
function layerLook({
  i,
  active,
  previous,
  mode,
  drag,
  leaving,
  reducedMotion,
}: {
  i: number
  active: number
  previous: number | null
  mode: PhotoInputMode
  drag: PhotoDrag | null
  leaving: boolean
  reducedMotion: boolean
}): LayerLook {
  if (drag) {
    const slide = drag.settling
      ? `transform ${PHOTO_SWIPE.settleMs}ms cubic-bezier(0.22,1,0.36,1)`
      : 'none'
    if (i === active) return { opacity: 1, z: 2, x: drag.offset, transition: slide }
    if (i === drag.neighbor) {
      const side = drag.neighbor > active ? drag.width : -drag.width
      return { opacity: 1, z: 2, x: drag.offset + side, transition: slide }
    }
    return { opacity: 0, z: 0, x: 0, transition: 'none' }
  }
  // Con ratón la portada es la de la tarjeta (con su zoom): la capa 0 no se usa.
  const shown = (j: number) => !(j === 0 && mode === 'hover')
  const fade = (ms: number) => (reducedMotion ? 'none' : `opacity ${ms}ms ease-in-out`)
  if (i === active && shown(i)) {
    return { opacity: 1, z: 2, x: 0, transition: fade(PHOTO_CYCLE_TIMING.fade) }
  }
  if (i === previous) {
    // Queda debajo de la nueva (fundido cruzado real) o se desvanece sobre la portada.
    if (shown(active)) return { opacity: 1, z: 1, x: 0, transition: 'none' }
    const ms = leaving ? PHOTO_CYCLE_TIMING.leave : PHOTO_CYCLE_TIMING.fade
    return { opacity: 0, z: 1, x: 0, transition: fade(ms) }
  }
  return { opacity: 0, z: 0, x: 0, transition: 'none' }
}

export const CardPhotoCycler = memo(function CardPhotoCycler({
  cover,
  photos,
  sizes,
  className,
}: {
  /** Portada tal cual la pinta la tarjeta (mismo `srcset`: sale de la caché). */
  cover: CyclerCover | null
  /** Fotos 2.ª–6.ª livianas (`galleryThumbs`). */
  photos: readonly CardPhoto[]
  /** `sizes` de la tarjeta (las capas piden el mismo tamaño que la portada). */
  sizes: string
  className?: string
}) {
  const overlay = useRef<HTMLDivElement>(null)
  const count = cover ? 1 + photos.length : 0
  const reducedMotion = usePrefersReducedMotion()
  const cycle = usePhotoCycle({ count, reducedMotion })
  const { drag, mode } = usePhotoGestures({ overlay, cycle, count, reducedMotion })
  const { state, markReady, markFailed } = cycle
  const { active, previous, phase, leaving, step } = state

  // Acercamiento lento de la foto que entra; las que ya no se ven vuelven a su escala.
  const imgs = useRef(new Map<number, HTMLImageElement>())
  const zooms = useRef(new Map<number, Animation>())
  // biome-ignore lint/correctness/useExhaustiveDependencies: `step` reinicia el acercamiento en cada avance
  useEffect(() => {
    for (const [i, anim] of zooms.current) {
      if (i !== active && i !== previous) {
        anim.cancel()
        zooms.current.delete(i)
      }
    }
    const img = imgs.current.get(active)
    if (phase !== 'playing' || reducedMotion || !img) return
    zooms.current.get(active)?.cancel()
    const zoom = animate(
      img,
      [{ transform: 'scale(1)' }, { transform: `scale(${KEN_BURNS_SCALE})` }],
      {
        duration: PHOTO_CYCLE_TIMING.interval + PHOTO_CYCLE_TIMING.fade,
        easing: 'linear',
        fill: 'forwards',
      },
    )
    if (zoom) zooms.current.set(active, zoom)
  }, [active, previous, phase, step, reducedMotion])

  useEffect(() => {
    const anims = zooms.current
    return () => {
      for (const a of anims.values()) a.cancel()
      anims.clear()
    }
  }, [])

  if (!cover || count < 2) return null
  const engaged = phase === 'playing' || phase === 'manual' || drag !== null
  // En táctil la portada también es capa (se desliza junto a las demás).
  const withCover = mode === 'touch' && (phase !== 'idle' || leaving || drag !== null)
  const layers = [...(withCover ? [0] : []), ...state.mounted]
  const photoOf = (i: number): CyclerCover =>
    i === 0 ? cover : { src: photos[i - 1]?.url ?? '', srcSet: srcSetOf(photos[i - 1]?.variants) }

  return (
    <div
      ref={overlay}
      aria-hidden="true"
      data-photo-cycler=""
      data-active={active}
      // Con las rayitas a la vista, la tarjeta puede esconder lo que choque con ellas (`peer-data-engaged:`).
      data-engaged={engaged && !leaving ? '' : undefined}
      className={cn('pointer-events-none absolute inset-0 isolate overflow-hidden', className)}
    >
      {layers.map((i) => {
        const look = layerLook({ i, active, previous, mode, drag, leaving, reducedMotion })
        const { src, srcSet } = photoOf(i)
        const style: CSSProperties = {
          opacity: look.opacity,
          zIndex: look.z,
          transform: look.x ? `translate3d(${look.x}px,0,0)` : undefined,
          transition: look.transition,
        }
        return (
          <div key={i} data-layer={i} className="absolute inset-0" style={style}>
            <img
              ref={(el) => {
                if (el) imgs.current.set(i, el)
                else imgs.current.delete(i)
              }}
              src={src}
              srcSet={srcSet}
              sizes={srcSet ? sizes : undefined}
              alt=""
              loading="lazy"
              decoding="async"
              draggable={false}
              onLoad={(e) => {
                // Solo se muestra decodificada (sin huecos ni cuadros a medio pintar).
                const el = e.currentTarget
                const done = () => markReady(i)
                if (typeof el.decode === 'function') el.decode().then(done, done)
                else done()
              }}
              onError={() => markFailed(i)}
              className="size-full origin-center select-none object-cover"
            />
          </div>
        )
      })}
      <PhotoBars
        count={count}
        active={active}
        visible={engaged && !leaving}
        mounted={engaged || leaving}
        playing={phase === 'playing' && !reducedMotion}
        step={step}
        duration={PHOTO_CYCLE_TIMING.interval}
      />
    </div>
  )
})
