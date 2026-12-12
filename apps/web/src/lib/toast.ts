import { type ExternalToast, toast as sonner } from 'sonner'

/*
 * Avisos del panel (sonner) con AGRUPADO: el mismo aviso repetido mientras sigue
 * en pantalla no apila copias, actualiza el que ya está con un contador («Guardado (×3)»). Todo
 * el panel importa `toast` desde aquí (nunca de 'sonner' directo). Si el llamador ya da un `id`
 * propio, se respeta tal cual (sin agrupar).
 */

type Kind = 'success' | 'error' | 'info' | 'warning' | 'message'
type Message = Parameters<typeof sonner.success>[0]

/** Lo que dura un aviso (igual que el `duration` del Toaster). */
export const TOAST_MS = 4500

const groups = new Map<string, { count: number; until: number }>()

function grouped(kind: Kind, message: Message, opts?: ExternalToast) {
  if (typeof message !== 'string' || opts?.id !== undefined) return sonner[kind](message, opts)
  const key = `${kind}:${message}`
  const now = Date.now()
  const prev = groups.get(key)
  const count = prev && prev.until > now ? prev.count + 1 : 1
  groups.set(key, { count, until: now + (opts?.duration ?? TOAST_MS) })
  return sonner[kind](count > 1 ? `${message} (×${count})` : message, { ...opts, id: key })
}

export const toast = {
  success: (m: Message, o?: ExternalToast) => grouped('success', m, o),
  error: (m: Message, o?: ExternalToast) => grouped('error', m, o),
  info: (m: Message, o?: ExternalToast) => grouped('info', m, o),
  warning: (m: Message, o?: ExternalToast) => grouped('warning', m, o),
  message: (m: Message, o?: ExternalToast) => grouped('message', m, o),
  dismiss: (id?: string | number) => sonner.dismiss(id),
}
