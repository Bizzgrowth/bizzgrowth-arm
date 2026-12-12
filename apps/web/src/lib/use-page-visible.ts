import { useSyncExternalStore } from 'react'

/*
 * ¿La pestaña está a la vista? (`document.visibilityState`). Para no dar por «leído» lo que
 * llega mientras la persona está en otra pestaña o ventana minimizada (como WhatsApp Web).
 */

function subscribe(onChange: () => void) {
  document.addEventListener('visibilitychange', onChange)
  return () => document.removeEventListener('visibilitychange', onChange)
}

const visible = () => document.visibilityState === 'visible'

export function usePageVisible(): boolean {
  return useSyncExternalStore(subscribe, visible, () => true)
}
