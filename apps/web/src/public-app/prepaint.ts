/*
 * Primera pintura de las páginas dinámicas: el documento de `/p/*` llega con el esqueleto
 * del build ya completado por la API (nombre, titular, foto principal). Antes de que React lo
 * reemplace se guarda lo que el usuario alcanzó a escribir (`data-prepaint` en el input) para
 * no perderlo, y los componentes saben que su contenido YA estaba a la vista (sin
 * animación de entrada que lo haga desaparecer y volver).
 */

interface PrepaintedInput {
  value: string
  focused: boolean
}

const state = { shell: false, inputs: new Map<string, PrepaintedInput>() }

export function capturePrepaint(root: HTMLElement) {
  state.shell = Boolean(root.dataset.shell)
  for (const el of root.querySelectorAll<HTMLInputElement>('input[data-prepaint]')) {
    const key = el.dataset.prepaint
    if (key) state.inputs.set(key, { value: el.value, focused: document.activeElement === el })
  }
}

/** ¿La página llegó pre-pintada por la API? (en el panel siempre `false`). */
export const wasPrepainted = () => state.shell

/** Lo escrito en el input `key` del esqueleto (una sola vez). */
export function takePrepaintedInput(key: string): PrepaintedInput | undefined {
  const v = state.inputs.get(key)
  state.inputs.delete(key)
  return v
}
