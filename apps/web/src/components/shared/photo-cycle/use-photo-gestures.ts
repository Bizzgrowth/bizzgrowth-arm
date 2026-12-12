import { type RefObject, useEffect, useRef, useState } from 'react'
import { autoplayAllowed, registerAutoplay, releaseAutoplay } from './photo-autoplay'
import { PHOTO_SWIPE, swipeAxis, swipeNeighbor, swipeOffset, swipeTarget } from './photo-swipe'
import type { PhotoCycle } from './use-photo-cycle'

/*
 * Conecta el ciclo de fotos con la TARJETA entera: el enlace de la tarjeta cubre todo con
 * su `::after`, así que los oyentes van en la raíz (`[data-photo-card]`) y no en la foto.
 *   - Ratón (`pointerType = mouse`) y foco de teclado visible → start/stop.
 *   - Táctil: deslizar horizontal sobre la foto (si la raíz tiene `touch-action: pan-y`; en un
 *     carrusel horizontal no, porque el gesto es del carrusel) y reproducción automática.
 */

export interface PhotoDrag {
  /** Desplazamiento horizontal pintado (px). */
  offset: number
  /** Vecina que entra (null = efecto goma). */
  neighbor: number | null
  width: number
  /** Asentándose tras soltar (con transición). */
  settling: boolean
}

export type PhotoInputMode = 'hover' | 'touch'

interface Gesture {
  id: number
  x0: number
  y0: number
  t: number
  x: number
  axis: 'pending' | 'x' | 'y'
  width: number
  velocity: number
}

export function usePhotoGestures({
  overlay,
  cycle,
  count,
  reducedMotion,
}: {
  overlay: RefObject<HTMLElement | null>
  cycle: PhotoCycle
  count: number
  reducedMotion: boolean
}) {
  const [drag, setDrag] = useState<PhotoDrag | null>(null)
  const [mode, setMode] = useState<PhotoInputMode>('hover')
  // El estado más reciente para los oyentes nativos (registrados una sola vez).
  const live = useRef({ cycle, drag, count, reducedMotion })
  live.current = { cycle, drag, count, reducedMotion }

  useEffect(() => {
    const photo = overlay.current
    const root = photo?.closest<HTMLElement>('[data-photo-card]') ?? photo?.parentElement
    if (!photo || !root || count < 2) return
    let hovered = false
    let focused = false
    let gesture: Gesture | null = null
    let suppressClickUntil = 0
    let settle: ReturnType<typeof setTimeout> | null = null
    let frame = 0
    const saveData =
      (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData ===
      true

    const enter = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return
      hovered = true
      setMode('hover')
      live.current.cycle.start()
    }
    const leave = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return
      hovered = false
      if (!focused) live.current.cycle.stop()
    }
    const focusIn = (e: FocusEvent) => {
      const t = e.target as HTMLElement
      if (!t.matches?.(':focus-visible')) return
      focused = true
      setMode('hover')
      live.current.cycle.start()
    }
    const focusOut = (e: FocusEvent) => {
      if (root.contains(e.relatedTarget as Node | null)) return
      focused = false
      if (!hovered) live.current.cycle.stop()
    }

    const swipeAllowed = () => getComputedStyle(root).touchAction.includes('pan-y')
    const inPhoto = (e: PointerEvent) => {
      const r = photo.getBoundingClientRect()
      return (
        e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom
      )
    }
    const paint = (g: Gesture) => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const { cycle: c, count: n } = live.current
        const dx = g.x - g.x0
        const neighbor = swipeNeighbor(dx, c.state.active, n)
        const ready = neighbor !== null && c.state.ready.includes(neighbor)
        if (neighbor !== null && !ready) c.preload(neighbor)
        setDrag({
          offset: live.current.reducedMotion ? 0 : swipeOffset(dx, g.width, ready),
          neighbor: ready ? neighbor : null,
          width: g.width,
          settling: false,
        })
      })
    }
    const down = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' || !e.isPrimary || !inPhoto(e) || !swipeAllowed()) return
      setMode('touch')
      const width = photo.getBoundingClientRect().width
      gesture = {
        id: e.pointerId,
        x0: e.clientX,
        y0: e.clientY,
        t: e.timeStamp,
        x: e.clientX,
        axis: 'pending',
        width,
        velocity: 0,
      }
      // Tocar la foto es intención: se precarga la siguiente (salvo ahorro de datos).
      if (!saveData) live.current.cycle.preload(live.current.cycle.state.active + 1)
    }
    const move = (e: PointerEvent) => {
      const g = gesture
      if (!g || e.pointerId !== g.id) return
      const dt = Math.max(1, e.timeStamp - g.t)
      g.velocity = (e.clientX - g.x) / dt
      g.x = e.clientX
      g.t = e.timeStamp
      if (g.axis === 'pending') {
        g.axis = swipeAxis(g.x - g.x0, e.clientY - g.y0)
        if (g.axis === 'y') {
          gesture = null
          return
        }
        if (g.axis === 'x') {
          // Deja de ser la reproducción automática: el usuario manda en esta tarjeta.
          releaseAutoplay(root)
          live.current.cycle.hold()
        }
      }
      if (g.axis === 'x') paint(g)
    }
    const end = (e: PointerEvent) => {
      const g = gesture
      if (!g || e.pointerId !== g.id) return
      gesture = null
      cancelAnimationFrame(frame)
      if (g.axis !== 'x') return
      suppressClickUntil = performance.now() + 400
      const { cycle: c, count: n, reducedMotion: rm } = live.current
      const dx = e.type === 'pointercancel' ? 0 : g.x - g.x0
      const neighbor = swipeNeighbor(dx, c.state.active, n)
      const ready = neighbor !== null && c.state.ready.includes(neighbor)
      const target = swipeTarget({
        dx,
        velocity: g.velocity,
        width: g.width,
        active: c.state.active,
        count: n,
        neighborReady: ready,
      })
      if (rm) {
        setDrag(null)
        c.goTo(target)
        return
      }
      const committed = target !== c.state.active
      setDrag({
        offset: committed ? Math.sign(dx) * g.width : 0,
        neighbor: ready ? neighbor : null,
        width: g.width,
        settling: true,
      })
      if (settle) clearTimeout(settle)
      settle = setTimeout(() => {
        settle = null
        if (committed) live.current.cycle.goTo(target)
        setDrag(null)
      }, PHOTO_SWIPE.settleMs)
    }
    const click = (e: MouseEvent) => {
      if (performance.now() > suppressClickUntil) return
      e.preventDefault()
      e.stopPropagation()
    }

    root.addEventListener('pointerenter', enter)
    root.addEventListener('pointerleave', leave)
    root.addEventListener('focusin', focusIn)
    root.addEventListener('focusout', focusOut)
    root.addEventListener('pointerdown', down, { passive: true })
    root.addEventListener('pointermove', move, { passive: true })
    root.addEventListener('pointerup', end)
    root.addEventListener('pointercancel', end)
    root.addEventListener('click', click, { capture: true })
    const unregister = autoplayAllowed()
      ? registerAutoplay({
          el: root,
          start: () => {
            const c = live.current.cycle
            if (c.state.phase === 'manual' || gesture) return false
            setMode('touch')
            c.start()
            return true
          },
          stop: () => live.current.cycle.stop(),
          hidden: () => live.current.cycle.reset(),
        })
      : null
    return () => {
      root.removeEventListener('pointerenter', enter)
      root.removeEventListener('pointerleave', leave)
      root.removeEventListener('focusin', focusIn)
      root.removeEventListener('focusout', focusOut)
      root.removeEventListener('pointerdown', down)
      root.removeEventListener('pointermove', move)
      root.removeEventListener('pointerup', end)
      root.removeEventListener('pointercancel', end)
      root.removeEventListener('click', click, { capture: true })
      unregister?.()
      cancelAnimationFrame(frame)
      if (settle) clearTimeout(settle)
    }
  }, [overlay, count])

  return { drag, mode }
}
