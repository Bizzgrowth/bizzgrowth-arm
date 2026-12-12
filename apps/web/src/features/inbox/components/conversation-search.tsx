import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, ChevronDown, ChevronUp, Search, X } from 'lucide-react'
import { type KeyboardEvent, useEffect, useState } from 'react'
import { useDebouncedValue } from '@/components/shared/use-debounced-value'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { jumpToMessage } from '@/features/leads/components/use-thread-jump'
import { cn } from '@/lib/utils'
import { listTime } from '../labels'
import { searchQuery } from '../tools-api'

/*
 * Buscar dentro de la conversación (como WhatsApp): resultados del más reciente al más
 * antiguo; Enter / ↓ salta al siguiente, Mayús+Enter / ↑ al anterior; clic en un resultado lo
 * centra y resalta en el historial (carga mensajes anteriores si hace falta).
 */

function highlight(snippet: string, q: string) {
  const i = snippet.toLowerCase().indexOf(q.toLowerCase())
  if (i < 0 || !q) return snippet
  return (
    <>
      {snippet.slice(0, i)}
      <mark className="rounded-sm bg-warning/40 px-0.5 text-foreground">
        {snippet.slice(i, i + q.length)}
      </mark>
      {snippet.slice(i + q.length)}
    </>
  )
}

export function ConversationSearch({
  conversationId,
  onClose,
  mobile = false,
}: {
  conversationId: string
  onClose: () => void
  mobile?: boolean
}) {
  const [text, setText] = useState('')
  const q = useDebouncedValue(text.trim())
  const res = useQuery(searchQuery(conversationId, q))
  const items = res.data?.items ?? []
  const [current, setCurrent] = useState(-1)

  // biome-ignore lint/correctness/useExhaustiveDependencies: al cambiar la búsqueda
  useEffect(() => setCurrent(-1), [q])

  const go = (i: number) => {
    const hit = items[i]
    if (!hit) return
    setCurrent(i)
    jumpToMessage(conversationId, hit.messageId)
  }
  const step = (d: 1 | -1) => {
    if (!items.length) return
    go(current < 0 ? 0 : (current + d + items.length) % items.length)
  }
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === 'ArrowDown') {
      e.preventDefault()
      step(e.shiftKey ? -1 : 1)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      step(-1)
    } else if (e.key === 'Escape') {
      e.preventDefault() // cierra la búsqueda, no el chat (esc-to-close.tsx)
      onClose()
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-conversation-search>
      <header className="flex h-14 shrink-0 items-center gap-2 border-b px-3">
        <Button
          variant="ghost"
          size="icon"
          onClick={onClose}
          aria-label={mobile ? 'Volver al chat' : 'Cerrar la búsqueda'}
        >
          {mobile ? <ArrowLeft /> : <X />}
        </Button>
        <h2 className="font-display font-semibold">Buscar mensajes</h2>
      </header>
      <div className="flex items-center gap-1.5 border-b p-3">
        <Input
          type="search"
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
          placeholder="Buscar en este chat…"
          aria-label="Buscar en este chat"
          leading={<Search className="size-4" aria-hidden="true" />}
          className="h-9"
        />
        <Button
          variant="ghost"
          size="icon"
          className="size-9 shrink-0"
          aria-label="Resultado anterior"
          disabled={!items.length}
          onClick={() => step(-1)}
        >
          <ChevronUp />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-9 shrink-0"
          aria-label="Resultado siguiente"
          disabled={!items.length}
          onClick={() => step(1)}
        >
          <ChevronDown />
        </Button>
      </div>
      <p className="px-4 pt-2 text-muted-foreground text-xs" aria-live="polite">
        {q.length < 2
          ? 'Escribe al menos 2 letras.'
          : res.isFetching
            ? 'Buscando…'
            : items.length
              ? `${current >= 0 ? `${current + 1} de ` : ''}${items.length}${res.data?.truncated ? '+' : ''} resultados`
              : 'Sin resultados en este chat.'}
      </p>
      <ol className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-2">
        {items.map((hit, i) => (
          <li key={hit.messageId}>
            <button
              type="button"
              onClick={() => go(i)}
              aria-current={i === current ? 'true' : undefined}
              className={cn(
                'grid w-full gap-0.5 rounded-lg px-3 py-2 text-left outline-none transition-colors duration-150',
                'hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50',
                i === current && 'bg-primary/8',
              )}
            >
              <span className="text-muted-foreground text-xs">
                {hit.role === 'user' ? 'Cliente' : 'Equipo o Empleado IA'} · {listTime(hit.at)}
              </span>
              <span className="line-clamp-2 break-words text-sm">{highlight(hit.snippet, q)}</span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  )
}

export default ConversationSearch
