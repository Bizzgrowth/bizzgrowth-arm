import { useEffect } from 'react'
import { type ImageVariant, isDataSaver } from '@/lib/responsive-image'
import { DEFAULT_ASPECT, fitContain, variantAspect } from './geometry'
import { photoSources } from './sources'

/**
 * Precarga la foto siguiente y después la anterior: solo cuando la actual ya llegó
 * (`enabled`), de a una, con prioridad baja y la misma versión que pintará el visor
 * (`srcset`/`sizes` con el ancho del escenario y el tope de la red). Con "ahorro de datos" o 2G no se precarga nada. Al cambiar de
 * foto se sueltan las que no terminaron, para que la nueva tenga la red para ella.
 */
export function useNeighborPreload({
  enabled,
  index,
  count,
  images,
  variants,
  stageWidth,
  stageHeight,
  onNaturalSize,
}: {
  enabled: boolean
  index: number
  count: number
  images: readonly string[]
  variants?: Record<string, readonly ImageVariant[] | undefined>
  stageWidth: number
  stageHeight: number
  onNaturalSize: (src: string, width: number, height: number) => void
}) {
  useEffect(() => {
    if (!enabled || count < 2 || isDataSaver()) return
    const stage = { width: stageWidth, height: stageHeight }
    const pending: HTMLImageElement[] = []
    let cancelled = false
    // De a una: primero la siguiente (el sentido más común) y, cuando termina, la anterior.
    const preload = (d: number, then?: () => void) => {
      const src = images[(index + d + count) % count]
      const sources = src ? photoSources(src, variants?.[src]) : null
      // Con versiones hace falta el ancho del escenario: sin él se bajaría el original completo.
      if (!src || !sources || (sources.srcSet && (stageWidth <= 0 || stageHeight <= 0))) {
        then?.()
        return
      }
      const pre = new Image()
      pre.decoding = 'async'
      pre.fetchPriority = 'low'
      pre.onload = () => {
        onNaturalSize(src, pre.naturalWidth, pre.naturalHeight)
        if (!cancelled) then?.()
      }
      pre.onerror = () => {
        if (!cancelled) then?.()
      }
      if (sources.srcSet) {
        const aspect = variantAspect(variants?.[src]) ?? DEFAULT_ASPECT
        pre.sizes = `${Math.ceil(fitContain(aspect, stage).width)}px`
        pre.srcset = sources.srcSet
      }
      pre.src = sources.src
      pending.push(pre)
    }
    preload(1, count > 2 ? () => preload(-1) : undefined)
    return () => {
      cancelled = true
      // Después de que la foto nueva pida la suya: si la vecina pasó a ser la actual, la descarga
      // ya tiene otro dueño y sigue; las demás se cancelan.
      globalThis.setTimeout(() => {
        for (const pre of pending) {
          if (pre.complete) continue
          pre.onload = null
          pre.onerror = null
          pre.removeAttribute('srcset')
          pre.removeAttribute('src')
        }
      }, 0)
    }
  }, [enabled, index, count, images, variants, stageWidth, stageHeight, onNaturalSize])
}
