/*
 * Interacciones ANTES de hidratar una isla. Las islas de más abajo se hidratan al acercarse
 * a la pantalla o al primer toque/foco; si el usuario pulsa un control (el selector "Tipo de
 * inmueble", el botón "Filtros"…) antes de que React termine, ese clic no tenía a quién llegar y
 * se perdía. Aquí se guarda el ÚLTIMO control pulsado sin acción nativa y, cuando la isla ya está
 * hidratada, se repite la pulsación (pointerdown → pointerup → click: Radix abre el selector con
 * `pointerdown` y el popover con `click`). Enlaces, campos y botones de envío no se tocan: su
 * acción nativa ya ocurrió sin JS.
 */

/** Controles cuya acción depende de React (sin comportamiento nativo útil). */
const CONTROLS = 'button, [role="combobox"], [role="tab"], [role="switch"]'

/** Un `<button>` de envío (explícito, o sin `type` dentro de un formulario) ya hizo lo suyo. */
function replayable(el: HTMLElement): boolean {
  if (el.hasAttribute('disabled')) return false
  if (el.tagName !== 'BUTTON') return true
  const type = el.getAttribute('type')
  if (type === 'submit' || type === 'reset') return false
  return type === 'button' || !el.closest('form')
}

export interface PendingClicks {
  /** El control pulsado antes de hidratar (una sola vez) o null. */
  take: () => HTMLElement | null
  /** Deja de escuchar (al hidratar). */
  stop: () => void
}

export function capturePendingClicks(island: HTMLElement): PendingClicks {
  let pending: HTMLElement | null = null
  const onClick = (e: Event) => {
    const target = e.target instanceof Element ? e.target.closest<HTMLElement>(CONTROLS) : null
    if (target && island.contains(target) && replayable(target)) pending = target
  }
  island.addEventListener('click', onClick, true)
  return {
    take: () => {
      const t = pending
      pending = null
      return t
    },
    stop: () => island.removeEventListener('click', onClick, true),
  }
}

declare global {
  /** Lo último pulsado dentro de una isla antes de que arrancara la app (`/entry-defer.js`). */
  var __inmoEarlyPress: Element | undefined
}

/** El control pulsado en `island` ANTES de que arrancara la app (si lo hubo), una sola vez. */
export function takeEarlyPress(island: HTMLElement): HTMLElement | null {
  const early = globalThis.__inmoEarlyPress
  if (!early || !island.contains(early)) return null
  globalThis.__inmoEarlyPress = undefined
  const target = early.closest<HTMLElement>(CONTROLS)
  return target && island.contains(target) && replayable(target) ? target : null
}

/** Repite la pulsación sobre el control (ya con sus manejadores de React). */
export function replayPress(target: HTMLElement) {
  if (!target.isConnected) return
  const init = { bubbles: true, cancelable: true, composed: true, button: 0, buttons: 1 }
  const Pointer = typeof PointerEvent === 'function' ? PointerEvent : MouseEvent
  target.dispatchEvent(
    new Pointer('pointerdown', { ...init, pointerType: 'mouse', isPrimary: true }),
  )
  target.dispatchEvent(new MouseEvent('mousedown', init))
  target.dispatchEvent(new Pointer('pointerup', { ...init, buttons: 0, pointerType: 'mouse' }))
  target.dispatchEvent(new MouseEvent('mouseup', { ...init, buttons: 0 }))
  target.click()
  target.focus({ preventScroll: true })
}
