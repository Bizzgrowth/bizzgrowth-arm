import { type RefObject, useEffect } from 'react'

/**
 * Rueda del mouse sobre una tira horizontal (miniaturas del visor): el giro vertical la desplaza
 * de lado, como en las galerías de fotos. Pedido del dueño: con el mouse sobre las
 * miniaturas no avanzaba y había que pulsar las flechas una y otra vez.
 * Solo cuando la tira se desborda y el gesto es vertical (un trackpad que ya mueve de lado se deja
 * tal cual). Escucha nativa con `passive: false` para poder frenar el desplazamiento de la página.
 */
export function useWheelScroll(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return
      // Líneas (Firefox) → píxeles aproximados; páginas → el ancho visible.
      const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? el.clientWidth : 1
      e.preventDefault()
      el.scrollBy({ left: e.deltaY * unit, behavior: 'auto' })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [ref])
}
