import { LazyMotion, MotionConfig } from 'motion/react'
import type { ReactNode } from 'react'

// Se inicia la descarga en cuanto se evalúa el módulo (en paralelo al render inicial).
const featuresPromise = import('./features').then((mod) => mod.default)
const loadFeatures = () => featuresPromise

/**
 * Proveedor global de motion:
 * - `LazyMotion strict`: solo se usan componentes `m.*` (≈5 KB) y las features llegan en un chunk aparte.
 * - `reducedMotion="user"`: respeta `prefers-reduced-motion` en todas las animaciones.
 */
export function MotionProvider({ children }: { children: ReactNode }) {
  return (
    <LazyMotion features={loadFeatures} strict>
      <MotionConfig reducedMotion="user">{children}</MotionConfig>
    </LazyMotion>
  )
}
