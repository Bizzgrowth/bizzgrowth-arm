import type { QuickReply } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { Zap } from 'lucide-react'
import { type KeyboardEvent, useEffect, useMemo, useState } from 'react'
import { useSession } from '@/features/auth/session'
import { cn } from '@/lib/utils'
import { quickRepliesQuery } from '../tools-api'

/*
 * Respuestas rápidas en el compositor: escribir "/" abre la lista (filtra por atajo o
 * título); ↑ ↓ eligen, Enter o Tab insertan, Esc cierra. Las variables se reemplazan al insertar:
 * {cliente} (primer nombre del cliente), {asesor} (el tuyo) y {inmobiliaria}.
 */

const first = (s: string | null | undefined) => s?.trim().split(/\s+/)[0] ?? ''

export function fillVariables(
  body: string,
  v: { cliente: string; asesor: string; inmobiliaria: string },
): string {
  return body
    .replaceAll('{cliente}', v.cliente || '')
    .replaceAll('{asesor}', v.asesor || '')
    .replaceAll('{inmobiliaria}', v.inmobiliaria || '')
    .replace(/ {2,}/g, ' ')
    .replace(/ ([,.!?])/g, '$1')
}

export function useQuickReplies(
  text: string,
  clientName: string | null,
  onInsert: (text: string) => void,
) {
  const session = useSession()
  const trigger = /^\/\S*$/.test(text)
  const q = useQuery(quickRepliesQuery(trigger))
  const [active, setActive] = useState(0)
  const [dismissed, setDismissed] = useState(false)
  const needle = text.slice(1).toLowerCase()
  const items = useMemo(
    () =>
      (q.data ?? [])
        .filter((r) => r.shortcut.startsWith(needle) || r.title.toLowerCase().includes(needle))
        .slice(0, 8),
    [q.data, needle],
  )
  // biome-ignore lint/correctness/useExhaustiveDependencies: al cambiar lo escrito
  useEffect(() => {
    setActive(0)
    if (!trigger) setDismissed(false)
  }, [needle, trigger])
  const open = trigger && !dismissed && items.length > 0

  const insert = (r: QuickReply) =>
    onInsert(
      fillVariables(r.body, {
        cliente: first(clientName),
        asesor: first(session?.user.name),
        inmobiliaria: session?.tenant.name ?? '',
      }),
    )

  /** Devuelve `true` si la tecla la manejó el menú. */
  const onKeyDown = (e: KeyboardEvent): boolean => {
    if (!open) return false
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const d = e.key === 'ArrowDown' ? 1 : -1
      setActive((i) => (i + d + items.length) % items.length)
      return true
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      const r = items[active]
      if (!r) return false
      e.preventDefault()
      insert(r)
      return true
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      setDismissed(true)
      return true
    }
    return false
  }

  const menu = open ? (
    <div
      role="listbox"
      aria-label="Respuestas rápidas"
      className="max-h-64 overflow-y-auto rounded-xl border bg-popover p-1 shadow-lg"
    >
      {items.map((r, i) => (
        <div
          key={r.id}
          role="option"
          aria-selected={i === active}
          tabIndex={-1}
          onMouseDown={(e) => {
            e.preventDefault()
            insert(r)
          }}
          onMouseEnter={() => setActive(i)}
          className={cn(
            'grid cursor-pointer gap-0.5 rounded-lg px-3 py-2',
            i === active && 'bg-accent',
          )}
        >
          <span className="flex items-center gap-2 text-sm">
            <Zap className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
            <code className="text-primary text-xs">/{r.shortcut}</code>
            <span className="truncate font-medium">{r.title}</span>
          </span>
          <span className="line-clamp-1 pl-5.5 text-muted-foreground text-xs">{r.body}</span>
        </div>
      ))}
    </div>
  ) : null

  return { open, menu, onKeyDown }
}
