import { useIsPresent } from 'motion/react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { type ImageVariant, networkImageCap } from '@/lib/responsive-image'
import { cn } from '@/lib/utils'
import { photoSources, previewOf } from './sources'

/** Si la nítida llega antes de esto (caché), se muestra sin fundido. */
const FAST_MS = 120
const FADE_MS = 320

type Phase = 'loading' | 'fading' | 'done'

/**
 * Foto del visor con carga progresiva: pinta al instante la versión que la página ya tiene
 * (difuminada y escalada a su tamaño) y la reemplaza con un fundido por la nítida cuando llega y
 * está decodificada. La nítida va con prioridad alta y, si la foto se abandona antes de llegar
 * (paso rápido de fotos), se suelta su descarga: el navegador la cancela si nadie más la usa.
 */
export function ProgressivePhoto({
  src,
  variants,
  thumb,
  width,
  height,
  alt,
  onReady,
  onNaturalSize,
  deferMs = 0,
}: {
  src: string
  variants?: readonly ImageVariant[]
  thumb?: string | null
  width: number
  height: number
  alt: string
  /** La nítida terminó (cargada o con error): el visor libera la tira y las vecinas. */
  onReady: (src: string) => void
  onNaturalSize?: (src: string, width: number, height: number) => void
  /** Espera antes de pedir la nítida (paso rápido de fotos: las de paso no se llegan a pedir). */
  deferMs?: number
}) {
  // Se calcula una vez por foto (el componente va con `key` por foto).
  const [preview] = useState(() => previewOf(src, variants, thumb))
  // El tope de la red se fija al montar: si la estimación cambia a mitad de descarga, no se reinicia.
  const [cap] = useState(networkImageCap)
  const { src: sharpSrc, srcSet } = photoSources(src, variants, cap)
  const [phase, setPhase] = useState<Phase>('loading')
  const imgRef = useRef<HTMLImageElement>(null)
  const startedAt = useRef(0)
  const loaded = useRef(false)
  // false mientras la foto sale con su animación (ya se pasó a otra).
  const present = useIsPresent()

  // `src`/`srcset` se asignan aquí (y no como props) para poder quitarlos al desmontar: así una
  // foto que ya no se ve deja de competir por la red. `sizes` va como prop: React lo pone antes.
  // Depende de los textos (no de objetos): repetir la asignación reiniciaría la descarga. El
  // navegador no siempre corta lo ya pedido (p. ej. si pasa por el Service Worker), por eso al
  // pasar fotos rápido la nítida se pide con una pequeña espera (`deferMs`), y una foto que ya
  // está saliendo no la pide ni sigue esperándola.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `deferMs` solo cuenta al montar
  useLayoutEffect(() => {
    const img = imgRef.current
    if (!img || !present) return
    const load = () => {
      startedAt.current = performance.now()
      if (srcSet) img.srcset = srcSet
      img.src = sharpSrc
    }
    const timer = deferMs > 0 ? globalThis.setTimeout(load, deferMs) : undefined
    if (timer === undefined) load()
    return () => {
      globalThis.clearTimeout(timer)
      // La que ya llegó se queda (se ve durante la salida); la que no, suelta su descarga.
      if (loaded.current) return
      img.removeAttribute('srcset')
      img.removeAttribute('src')
    }
  }, [sharpSrc, srcSet, present])

  // Fin del fundido sin depender de `transitionend` (pestaña oculta, movimiento reducido).
  useEffect(() => {
    if (phase !== 'fading') return
    const t = globalThis.setTimeout(() => setPhase('done'), FADE_MS + 60)
    return () => globalThis.clearTimeout(t)
  }, [phase])

  const settle = (img: HTMLImageElement, ok: boolean) => {
    // Una <img> a la que se le quitó el `src` también dispara eventos: se ignoran.
    if (!img.getAttribute('src')) return
    if (ok) {
      loaded.current = true
      onNaturalSize?.(src, img.naturalWidth, img.naturalHeight)
    }
    const show = () => {
      if (ok) setPhase(performance.now() - startedAt.current < FAST_MS ? 'done' : 'fading')
      onReady(src)
    }
    if (ok && typeof img.decode === 'function') img.decode().then(show, show)
    else show()
  }

  const loading = phase === 'loading'
  return (
    <div
      data-lightbox-photo
      style={{ width, height }}
      className="relative overflow-hidden rounded-[10px] bg-white/5 shadow-2xl will-change-transform"
    >
      {preview && phase !== 'done' && (
        <img
          src={preview}
          alt=""
          aria-hidden="true"
          draggable={false}
          fetchPriority="high"
          decoding="async"
          data-lightbox-preview
          className="absolute inset-0 size-full scale-[1.03] select-none object-cover blur-[5px] saturate-[1.1] sm:blur-sm"
        />
      )}
      {loading && (
        // Brillo sutil que avisa que la foto viene en camino (aparece solo si tarda).
        <span
          aria-hidden="true"
          className="absolute inset-0 animate-[fade-in_500ms_ease-out_700ms_both]"
        >
          <span className="absolute inset-0 animate-shimmer bg-[linear-gradient(110deg,transparent_35%,rgb(255_255_255/0.1)_50%,transparent_65%)] bg-size-[220%_100%] motion-reduce:animate-none" />
        </span>
      )}
      <img
        ref={imgRef}
        sizes={`${Math.ceil(width)}px`}
        alt={alt}
        draggable={false}
        decoding="async"
        fetchPriority="high"
        data-phase={phase}
        onLoad={(e) => settle(e.currentTarget, true)}
        onError={(e) => settle(e.currentTarget, false)}
        className={cn(
          'relative size-full select-none object-contain opacity-0',
          phase === 'fading' && 'opacity-100 transition-opacity duration-300 ease-out',
          phase === 'done' && 'opacity-100',
        )}
      />
    </div>
  )
}
