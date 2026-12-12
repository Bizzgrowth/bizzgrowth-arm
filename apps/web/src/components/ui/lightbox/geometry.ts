import type { ImageVariant } from '@/lib/responsive-image'
import { ease } from '@/motion/presets'

/* Medidas y animaciones del visor: encaje de la foto en el escenario y zoom FLIP desde/hacia
 * la miniatura. Funciones puras (salvo las que leen el DOM). */

/** Curva y duración del zoom desde/hacia la miniatura (FLIP con Web Animations, compositor). */
export const ZOOM_EASING = 'cubic-bezier(0.2, 0.8, 0.2, 1)'
export const ZOOM_IN_MS = 420
export const ZOOM_OUT_MS = 300
export const DEFAULT_ASPECT = 4 / 3
/** Margen de la foto dentro del escenario (px). */
const STAGE_PADDING = 12

export const prefersReducedMotion = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

export const slide = {
  enter: (dir: number) => ({ opacity: 0, x: dir * 72, scale: 0.98 }),
  center: { opacity: 1, x: 0, scale: 1, transition: { duration: 0.34, ease: ease.outExpo } },
  exit: (dir: number) => ({
    opacity: 0,
    x: dir * -72,
    scale: 0.98,
    transition: { duration: 0.2, ease: ease.out },
  }),
}

/** Proporción de una foto ya cargada en la página (p. ej. su miniatura), si existe. */
export function domAspect(src: string): number | undefined {
  if (typeof document === 'undefined') return undefined
  for (const im of Array.from(document.querySelectorAll('img'))) {
    if (im.getAttribute('src') === src && im.naturalWidth > 0 && im.naturalHeight > 0) {
      return im.naturalWidth / im.naturalHeight
    }
  }
  return undefined
}

/** Proporción conocida por las versiones de la foto (sin esperar a que cargue). */
export function variantAspect(variants: readonly ImageVariant[] | undefined): number | undefined {
  const v = variants?.[0]
  return v && v.width > 0 && v.height > 0 ? v.width / v.height : undefined
}

/** Rectángulo visible (no oculto ni de tamaño cero) del elemento de una miniatura. */
export function visibleRect(el: Element | null | undefined): DOMRect | null {
  if (!el) return null
  const r = el.getBoundingClientRect()
  if (r.width < 2 || r.height < 2) return null
  if (r.bottom < 0 || r.top > window.innerHeight) return null
  return r
}

export function fitContain(aspect: number, box: { width: number; height: number }) {
  const w = Math.max(0, box.width - STAGE_PADDING * 2)
  const h = Math.max(0, box.height - STAGE_PADDING * 2)
  if (w / h > aspect) return { width: h * aspect, height: h }
  return { width: w, height: w / aspect }
}

/** Transformación que lleva la foto (rect `to`) a la miniatura (rect `from`), recortada en "cover". */
export function flipFrame(from: DOMRect, to: DOMRect, radius: number) {
  const s = Math.max(from.width / to.width, from.height / to.height)
  const dx = from.left + from.width / 2 - (to.left + to.width / 2)
  const dy = from.top + from.height / 2 - (to.top + to.height / 2)
  const insetX = Math.max(0, (to.width - from.width / s) / 2)
  const insetY = Math.max(0, (to.height - from.height / s) / 2)
  return {
    transform: `translate(${dx}px, ${dy}px) scale(${s})`,
    clipPath: `inset(${insetY}px ${insetX}px round ${radius / s}px)`,
  }
}
export const REST_FRAME = {
  transform: 'translate(0px, 0px) scale(1)',
  clipPath: 'inset(0px 0px round 10px)',
}
