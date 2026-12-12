import { useEffect, useState } from 'react'

/** Espera al escribir antes de buscar en el servidor. */
export const SEARCH_DEBOUNCE_MS = 300

/**
 * Valor que solo cambia cuando `value` deja de cambiar durante `ms`. Para búsquedas en el
 * servidor: `useDeferredValue` difiere el render pero NO las peticiones (había una por tecla).
 * Vaciar el texto se aplica al instante (volver a la lista completa no debe esperar).
 */
export function useDebouncedValue<T>(value: T, ms = SEARCH_DEBOUNCE_MS): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    if (value === '' || ms <= 0) {
      setDebounced(value)
      return
    }
    const t = setTimeout(() => setDebounced(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return debounced
}
