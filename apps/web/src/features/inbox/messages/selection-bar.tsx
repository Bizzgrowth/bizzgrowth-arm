import { type Message, messageSchema, starResultSchema } from '@inmobiliaria/contracts'
import { useQueryClient } from '@tanstack/react-query'
import { Copy, EyeOff, Forward, Star, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { useState } from 'react'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { Button } from '@/components/ui/button'
import { formatDateTime } from '@/features/properties/format'
import { api } from '@/lib/api-client'
import { toast } from '@/lib/toast'
import { useThreadActions } from './context'
import { patchCachedMessage } from './use-message-actions'

/*
 * Selección de varios mensajes (como WhatsApp): mientras hay mensajes elegidos, la barra
 * reemplaza la caja de escribir con Copiar (con hora y autor, como al exportar un chat de
 * WhatsApp), Destacar, Reenviar y Eliminar para mí. «Eliminar para todos» va uno por uno (cada
 * mensaje tiene su plazo y su política). La API valida cada acción por separado.
 */

const byTime = (list: Message[]) => [...list].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
const who = (m: Message) => (m.role === 'user' ? 'Cliente' : 'Equipo')

/** «[28 nov, 3:41 p. m.] Cliente: texto» por línea (conserva *negrilla* y _cursiva_). */
export function selectionAsText(list: Message[]): string {
  return byTime(list)
    .filter((m) => !m.contentWithheld)
    .map((m) => `[${formatDateTime(m.createdAt)}] ${who(m)}: ${m.media?.caption ?? m.content}`)
    .join('\n')
}

function SelectionBar() {
  const ctx = useThreadActions()
  const qc = useQueryClient()
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  if (!ctx) return null
  const { items, clear } = ctx.selection
  const conversationId = ctx.conversationId
  const n = items.length
  // Cada mensaje en SU conversación (el hilo une las del contacto).
  const url = (m: Message) => `/v1/conversations/${m.conversationId}/messages/${m.id}`
  // Directo a la API (un solo aviso al final, no uno por mensaje) y se actualiza la caché.
  const star = async (m: Message) => {
    await api.put(`${url(m)}/star`, { starred: true }, { schema: starResultSchema })
    patchCachedMessage(qc, conversationId, m.id, { ...m, starred: true })
  }
  const hide = async (m: Message) => {
    const next = await api.delete(url(m), { query: { for: 'me' }, schema: messageSchema })
    patchCachedMessage(qc, conversationId, m.id, next)
  }
  const each = async (run: (m: Message) => Promise<unknown>, done: string) => {
    setBusy(true)
    let ok = 0
    for (const m of byTime(items)) {
      try {
        await run(m)
        ok++
      } catch {
        // Sin permiso, ya hecho o fuera de plazo: se sigue con los demás y se avisa al final.
      }
    }
    setBusy(false)
    if (ok) toast.success(done)
    if (ok < items.length) {
      toast.error(
        `${items.length - ok} no se pudieron (permisos de tu rol o Configuración › Bandeja)`,
      )
    }
    clear()
  }
  return (
    <div
      role="toolbar"
      aria-label={`${n} mensajes seleccionados`}
      className="flex items-center gap-1 border-t bg-card px-2 py-2 sm:gap-2 sm:px-4"
    >
      <Button variant="ghost" size="icon" onClick={clear} aria-label="Cancelar la selección">
        <X />
      </Button>
      <span className="flex-1 font-medium text-sm" aria-live="polite">
        {n === 1 ? '1 seleccionado' : `${n} seleccionados`}
      </span>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Copiar"
        title="Copiar"
        onClick={() =>
          navigator.clipboard?.writeText(selectionAsText(items)).then(
            () => {
              toast.success(n === 1 ? 'Mensaje copiado' : 'Mensajes copiados')
              clear()
            },
            () => toast.error('No se pudo copiar'),
          )
        }
      >
        <Copy />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Destacar"
        title="Destacar"
        disabled={busy}
        onClick={() =>
          void each(star, 'Mensajes destacados').then(
            () => void qc.invalidateQueries({ queryKey: ['inbox', 'starred'] }),
          )
        }
      >
        <Star />
      </Button>
      {ctx.canWrite && (
        <Button
          variant="ghost"
          size="icon"
          aria-label="Reenviar"
          title="Reenviar"
          disabled={busy || items.some((m) => m.deletedAt)}
          onClick={() => {
            ctx.onForward(items)
            clear()
          }}
        >
          <Forward />
        </Button>
      )}
      {ctx.canWrite && (
        <Button
          variant="ghost"
          size="icon"
          aria-label="Eliminar para mí"
          title="Eliminar para mí"
          disabled={busy}
          onClick={() => setConfirm(true)}
        >
          <EyeOff />
        </Button>
      )}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`¿Eliminar ${n === 1 ? 'el mensaje' : `${n} mensajes`} para mí?`}
        description="Se ocultan del hilo con una marca que el equipo puede expandir; un administrador los restaura. En WhatsApp no cambia nada."
        confirmLabel="Eliminar"
        destructive
        loading={busy}
        onConfirm={() => void each(hide, 'Mensajes ocultos').then(() => setConfirm(false))}
      />
    </div>
  )
}

/** La caja de escribir, o la barra de selección mientras haya mensajes elegidos. */
export function ComposerOrSelection({ children }: { children: ReactNode }) {
  const ctx = useThreadActions()
  return ctx && ctx.selection.ids.size > 0 ? <SelectionBar /> : children
}
