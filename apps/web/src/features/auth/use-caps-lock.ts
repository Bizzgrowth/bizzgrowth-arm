import { type KeyboardEvent, useCallback, useState } from 'react'

/**
 * Detecta Bloq Mayús mientras se escribe en un campo de contraseña (aviso, no bloqueo).
 * `onKey` va en onKeyDown/onKeyUp del `<input>`; `reset` al perder el foco.
 */
export function useCapsLock() {
  const [capsLock, setCapsLock] = useState(false)
  const onKey = useCallback((e: KeyboardEvent<HTMLInputElement>) => {
    if (typeof e.getModifierState === 'function') setCapsLock(e.getModifierState('CapsLock'))
  }, [])
  const reset = useCallback(() => setCapsLock(false), [])
  return { capsLock, onKey, reset }
}
