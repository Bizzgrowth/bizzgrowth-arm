import { messagePageSchema, messagePreviewOf, starredPageSchema } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { EyeOff, RotateCcw, Star } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { formatTime } from '@/features/properties/format'
import { api } from '@/lib/api-client'
import { cn } from '@/lib/utils'
import { useThreadActions } from './context'
import { useMessageActions } from './use-message-actions'

/*
 * «Destacados» de la conversación: MIS mensajes con estrella (personal, como WhatsApp) y,
 * para el admin, «Eliminados para mí» con «Restaurar» (auditoría). Tocar uno lo muestra en el
 * historial si está cargado.
 */

const jump = (id: string) => {
  const el = document.querySelector(`[data-message-id="${id}"]`)
  el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
}

export function StarredButton() {
  const ctx = useThreadActions()
  const [open, setOpen] = useState<null | 'starred' | 'hidden'>(null)
  if (!ctx) return null
  return (
    <>
      <span className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => setOpen('starred')}
          className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium hover:bg-accent"
        >
          <Star className="size-3.5" aria-hidden="true" /> Destacados
        </button>
        {ctx.canModerate && (
          <button
            type="button"
            onClick={() => setOpen('hidden')}
            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium hover:bg-accent"
          >
            <EyeOff className="size-3.5" aria-hidden="true" /> Eliminados
          </button>
        )}
      </span>
      <Sheet open={open !== null} onOpenChange={(o) => !o && setOpen(null)}>
        <SheetContent side="right" className="w-full sm:max-w-sm">
          <SheetHeader>
            <SheetTitle>{open === 'hidden' ? 'Eliminados para mí' : 'Mis destacados'}</SheetTitle>
          </SheetHeader>
          {open === 'starred' && (
            <StarredList conversationId={ctx.conversationId} onPick={() => setOpen(null)} />
          )}
          {open === 'hidden' && <HiddenList conversationId={ctx.conversationId} />}
        </SheetContent>
      </Sheet>
    </>
  )
}

function StarredList({ conversationId, onPick }: { conversationId: string; onPick: () => void }) {
  const q = useQuery({
    queryKey: ['inbox', 'starred', conversationId],
    queryFn: ({ signal }) =>
      api.get('/v1/inbox/starred', {
        query: { conversationId },
        schema: starredPageSchema,
        signal,
      }),
  })
  const items = q.data?.items ?? []
  if (!q.isPending && items.length === 0) {
    return (
      <p className="px-4 py-10 text-center text-muted-foreground text-sm">
        Aún no destacas mensajes. Usa «Destacar» en el menú de un mensaje.
      </p>
    )
  }
  return (
    <ul className="grid gap-2 overflow-y-auto px-4 pb-6">
      {items.map((s) => (
        <li key={s.message.id}>
          <button
            type="button"
            onClick={() => {
              onPick()
              setTimeout(() => jump(s.message.id), 250)
            }}
            className="grid w-full gap-1 rounded-xl border bg-card p-3 text-left text-sm transition hover:bg-accent"
          >
            <span className="flex items-center justify-between text-muted-foreground text-xs">
              <span>{s.message.role === 'user' ? 'Cliente' : 'Equipo'}</span>
              <span>{formatTime(s.message.createdAt)}</span>
            </span>
            <span className="line-clamp-3">{messagePreviewOf(s.message)}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

function HiddenList({ conversationId }: { conversationId: string }) {
  const actions = useMessageActions(conversationId)
  const q = useQuery({
    queryKey: ['inbox', 'hidden', conversationId],
    queryFn: ({ signal }) =>
      api.get(`/v1/conversations/${conversationId}/messages`, {
        query: { includeHidden: 'true', limit: 200, order: 'desc', thread: 'contact' },
        schema: messagePageSchema,
        signal,
      }),
  })
  const items = (q.data?.items ?? []).filter((m) => m.hiddenAt)
  if (!q.isPending && items.length === 0) {
    return (
      <p className="px-4 py-10 text-center text-muted-foreground text-sm">
        No hay mensajes eliminados.
      </p>
    )
  }
  return (
    <ul className="grid gap-2 overflow-y-auto px-4 pb-6">
      {items.map((m) => (
        <li key={m.id} className={cn('grid gap-2 rounded-xl border bg-card p-3 text-sm')}>
          <span className="flex items-center justify-between text-muted-foreground text-xs">
            <span>{m.role === 'user' ? 'Cliente' : 'Equipo'}</span>
            <span>{formatTime(m.createdAt)}</span>
          </span>
          <span className="line-clamp-3">{messagePreviewOf(m)}</span>
          <Button
            size="sm"
            variant="outline"
            className="justify-self-start"
            disabled={actions.restore.isPending}
            onClick={() => actions.restore.mutate(m.id, { onSuccess: () => void q.refetch() })}
          >
            <RotateCcw /> Restaurar
          </Button>
        </li>
      ))}
    </ul>
  )
}
