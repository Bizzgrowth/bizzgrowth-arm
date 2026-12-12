import { useCallback, useEffect, useState } from 'react'

/*
 * Borrador por chat (como WhatsApp): lo escrito y no enviado se conserva al cambiar de chat
 * y al recargar la pestaña (`sessionStorage`, con try/catch; se borra al cerrarla: el texto de un
 * cliente no queda guardado en el navegador más de la cuenta). Al enviar se limpia.
 */

const PREFIX = 'inmo-inbox-draft:'
const memory = new Map<string, string>()

function read(id: string): string {
  const hit = memory.get(id)
  if (hit !== undefined) return hit
  try {
    return window.sessionStorage.getItem(PREFIX + id) ?? ''
  } catch {
    return ''
  }
}

function write(id: string, text: string) {
  if (text) memory.set(id, text)
  else memory.delete(id)
  try {
    if (text) window.sessionStorage.setItem(PREFIX + id, text)
    else window.sessionStorage.removeItem(PREFIX + id)
  } catch {
    // Sin almacenamiento: el borrador vive mientras la página esté abierta.
  }
}

/** ¿Hay un borrador para este chat? (insignia "Borrador" en la lista). */
export const hasDraft = (conversationId: string) => read(conversationId).trim().length > 0

export function useComposerDraft(conversationId: string): [string, (text: string) => void] {
  const [text, setText] = useState(() => read(conversationId))
  useEffect(() => setText(read(conversationId)), [conversationId])
  const set = useCallback(
    (next: string) => {
      setText(next)
      write(conversationId, next)
    },
    [conversationId],
  )
  return [text, set]
}
