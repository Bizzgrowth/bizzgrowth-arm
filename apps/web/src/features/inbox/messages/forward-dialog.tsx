import { inboxPageSchema, type Message } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { Check, Search } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api-client'
import { cn } from '@/lib/utils'
import { leadLabel } from '../labels'
import { useMessageActions } from './use-message-actions'

/**
 * Reenviar uno o VARIOS mensajes (selección múltiple) a otros chats del mismo tenant (máx.
 * 5), como en WhatsApp. Varios salen en orden, uno tras otro; si uno falla, se avisa y se sigue.
 */
export function ForwardDialog({ msgs, onClose }: { msgs: Message[]; onClose: () => void }) {
  const [q, setQ] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const msg = msgs[0] as Message
  const actions = useMessageActions(msg.conversationId)
  const [sending, setSending] = useState(false)
  const send = async () => {
    setSending(true)
    const ordered = [...msgs].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    let ok = 0
    for (const m of ordered) {
      try {
        await actions.forward.mutateAsync({ id: m.id, conversationIds: picked })
        ok++
      } catch {
        // El error ya lo mostró el toast global; se siguen enviando los demás.
      }
    }
    setSending(false)
    if (ok > 0) onClose()
  }
  const list = useQuery({
    queryKey: ['inbox', 'forward-targets', q],
    queryFn: ({ signal }) =>
      api.get('/v1/inbox', {
        query: { q: q || undefined, limit: 30 },
        schema: inboxPageSchema,
        signal,
      }),
  })
  const items = (list.data?.items ?? []).filter((i) => i.conversationId !== msg.conversationId)
  const toggle = (id: string) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length < 5 ? [...p, id] : p))
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {msgs.length > 1 ? `Reenviar ${msgs.length} mensajes` : 'Reenviar mensaje'}
          </DialogTitle>
          <DialogDescription>
            Elige hasta 5 chats. Cada uno respeta su ventana de 24 h.
          </DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar cliente"
            aria-label="Buscar chat"
            className="pl-9"
          />
        </div>
        <ul className="grid max-h-72 gap-1 overflow-y-auto" aria-label="Chats">
          {items.map((i) => {
            const on = picked.includes(i.conversationId)
            return (
              <li key={i.conversationId}>
                <button
                  type="button"
                  onClick={() => toggle(i.conversationId)}
                  aria-pressed={on}
                  className={cn(
                    'flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm transition hover:bg-accent',
                    on && 'bg-primary/10',
                  )}
                >
                  <span
                    className={cn(
                      'grid size-5 place-items-center rounded-full border',
                      on && 'border-primary bg-primary text-primary-foreground',
                    )}
                  >
                    {on && <Check className="size-3" />}
                  </span>
                  <span className="truncate">{leadLabel(i)}</span>
                </button>
              </li>
            )
          })}
          {!list.isPending && items.length === 0 && (
            <li className="py-6 text-center text-muted-foreground text-sm">
              Sin chats para mostrar
            </li>
          )}
        </ul>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button disabled={picked.length === 0 || sending} onClick={() => void send()}>
            Reenviar{picked.length ? ` (${picked.length})` : ''}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
