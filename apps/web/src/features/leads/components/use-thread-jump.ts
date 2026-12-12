import { useEffect, useRef, useState } from 'react'

/*
 * Saltar a un mensaje del historial virtualizado (búsqueda dentro del chat de la bandeja).
 * Quien busca emite `jumpToMessage(conversationId, messageId)`; el hilo de ESA conversación
 * carga páginas anteriores hasta encontrarlo (máx. `MAX_PAGES`), lo centra y lo resalta 2 s.
 */

const EVENT = 'inbox:jump-to-message'
const MAX_PAGES = 30
const HIGHLIGHT_MS = 2200

interface JumpDetail {
  conversationId: string
  messageId: string
}

export function jumpToMessage(conversationId: string, messageId: string) {
  window.dispatchEvent(
    new CustomEvent<JumpDetail>(EVENT, { detail: { conversationId, messageId } }),
  )
}

export function useThreadJump(a: {
  conversationId: string
  /** Índice de la fila del mensaje (o -1 si aún no está cargado). */
  indexOf: (messageId: string) => number
  scrollToIndex: (index: number) => void
  hasOlder: boolean
  loadingOlder: boolean
  loadOlder: () => void
}): string | null {
  const [target, setTarget] = useState<string | null>(null)
  const [highlight, setHighlight] = useState<string | null>(null)
  const pages = useRef(0)

  useEffect(() => {
    const onJump = (e: Event) => {
      const d = (e as CustomEvent<JumpDetail>).detail
      if (d?.conversationId !== a.conversationId) return
      pages.current = 0
      setTarget(d.messageId)
    }
    window.addEventListener(EVENT, onJump)
    return () => window.removeEventListener(EVENT, onJump)
  }, [a.conversationId])

  const index = target ? a.indexOf(target) : -1
  useEffect(() => {
    if (!target) return
    if (index >= 0) {
      a.scrollToIndex(index)
      setHighlight(target)
      setTarget(null)
      return
    }
    if (a.hasOlder && !a.loadingOlder && pages.current < MAX_PAGES) {
      pages.current++
      a.loadOlder()
    } else if (!a.hasOlder || pages.current >= MAX_PAGES) {
      setTarget(null)
    }
  }, [target, index, a])

  useEffect(() => {
    if (!highlight) return
    const t = setTimeout(() => setHighlight(null), HIGHLIGHT_MS)
    return () => clearTimeout(t)
  }, [highlight])

  return highlight
}
