import { useEffect, useRef } from 'react'
import { useThreadActions } from '../messages/context'
import { useComposerState } from '../messages/thread-provider'

/*
 * Esc en un chat abierto, como WhatsApp Web, de lo más cercano a lo más general:
 *   1. respuesta citada o edición en curso → se cancela;
 *   2. mensajes seleccionados → se quita la selección;
 *   3. panel del contacto (perfil o búsqueda) abierto al lado → se cierra;
 *   4. si no queda nada → se cierra el chat.
 * Si hay una ventana, menú o lista abiertos, Esc es de ellos (Radix los cierra) y aquí no se hace
 * nada. Los campos que ya usan Esc (respuestas rápidas, búsqueda) lo marcan con `preventDefault`.
 * Va dentro de `InboxThreadProvider` (lee la respuesta, la edición y la selección).
 */

const OVERLAY =
  '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],[data-radix-popper-content-wrapper]'

export function EscToClose({
  panelOpen,
  onClosePanel,
  onClose,
}: {
  panelOpen: boolean
  onClosePanel?: () => void
  onClose: () => void
}) {
  const composer = useComposerState()
  const thread = useThreadActions()
  const live = useRef({ composer, thread, panelOpen, onClosePanel, onClose })
  live.current = { composer, thread, panelOpen, onClosePanel, onClose }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return
      if (document.querySelector(OVERLAY)) return
      const now = live.current
      e.preventDefault()
      if (now.composer?.editing || now.composer?.replyTo) {
        now.composer.setEditing(null)
        now.composer.setReplyTo(null)
      } else if (now.thread && now.thread.selection.ids.size > 0) {
        now.thread.selection.clear()
      } else if (now.panelOpen && now.onClosePanel) {
        now.onClosePanel()
      } else {
        now.onClose()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
  return null
}
