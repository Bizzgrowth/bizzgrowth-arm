import type { CopilotHistoryChat } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { SearchX, UserRound, UsersRound } from 'lucide-react'
import { EmployeeIaIcon } from '@/components/shared/employee-ia-icon'

import { QueryErrorState } from '@/components/shared/query-error-state'
import { EmptyState } from '@/components/ui/empty-state'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { listTime } from '../labels'
import { copilotChatsQuery } from './api'
import { PersonAvatar } from './copilot-person'
import { chatPreview } from './format'

/*
 * Lista de la Bandeja › «Copiloto»: un chat por grupo o por persona (chat directo) con el
 * copiloto del equipo. Se distingue de los chats de clientes por el avatar con el icono del equipo,
 * el tono verde de la marca y la insignia «Equipo · Copiloto». La búsqueda de la Bandeja filtra por
 * nombre del chat o de las personas. El chat directo muestra a la persona (su foto o iniciales
 * con la insignia del copiloto) y lo último con su tipo («📷 Foto», «🎙️ Nota de voz»).
 */

export function TeamBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-md bg-gold/16 px-1.5 py-0.5 font-medium text-[0.6875rem] text-gold-foreground dark:bg-gold/20 dark:text-gold',
        className,
      )}
    >
      <EmployeeIaIcon className="size-3" aria-hidden="true" />
      Equipo · Copiloto
    </span>
  )
}

export function CopilotAvatar({
  kind,
  size = 'md',
}: {
  kind: 'direct' | 'group'
  size?: 'md' | 'sm'
}) {
  const Icon = kind === 'group' ? UsersRound : UserRound
  return (
    <span
      aria-hidden="true"
      className={cn(
        'relative flex shrink-0 items-center justify-center rounded-full bg-gold/16 text-gold-foreground ring-1 ring-gold/30 dark:bg-gold/20 dark:text-gold',
        size === 'md' ? 'size-10' : 'size-9',
      )}
    >
      <Icon className="size-5" />
      <span className="absolute -right-0.5 -bottom-0.5 flex size-4 items-center justify-center rounded-full bg-card ring-2 ring-card">
        <EmployeeIaIcon className="size-3 text-gold-foreground dark:text-gold" />
      </span>
    </span>
  )
}

const matches = (c: CopilotHistoryChat, q: string) => {
  const needle = q.toLocaleLowerCase('es')
  return [c.title, ...c.people].some((s) => s.toLocaleLowerCase('es').includes(needle))
}

function CopilotChatRow({
  chat,
  selected,
  onOpen,
}: {
  chat: CopilotHistoryChat
  selected: boolean
  onOpen: (chat: string) => void
}) {
  return (
    <button
      type="button"
      onClick={() => onOpen(chat.chat)}
      aria-current={selected ? 'true' : undefined}
      data-copilot-row={chat.chat}
      className={cn(
        'relative flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left outline-none transition-colors duration-150',
        'hover:bg-accent/70 focus-visible:ring-2 focus-visible:ring-ring/50',
        selected && 'bg-gold/10 hover:bg-gold/14 dark:bg-gold/12',
      )}
    >
      {selected && (
        <span
          aria-hidden="true"
          className="absolute inset-y-2 left-0 w-[3px] rounded-full bg-gold"
        />
      )}
      {chat.person ? <PersonAvatar person={chat.person} /> : <CopilotAvatar kind={chat.kind} />}
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="truncate font-medium text-[0.9375rem] text-foreground/90 leading-tight">
            {chat.title}
          </span>
          <time
            dateTime={chat.lastAt}
            className="ml-auto shrink-0 text-muted-foreground text-xs tabular-nums"
          >
            {listTime(chat.lastAt)}
          </time>
        </span>
        <span
          className={cn(
            'truncate text-sm',
            chat.lastFrom === 'ignored'
              ? 'text-muted-foreground/80 italic'
              : 'text-muted-foreground',
          )}
        >
          {chatPreview(chat)}
        </span>
        <span className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5">
          <TeamBadge />
          <span className="text-[0.6875rem] text-muted-foreground">
            {chat.kind === 'group' ? 'Grupo' : 'Chat directo'}
          </span>
          {chat.pending > 0 && (
            <span className="inline-flex items-center rounded-md bg-warning/18 px-1.5 py-0.5 font-medium text-[0.6875rem] text-warning-foreground dark:text-warning">
              {chat.pending === 1
                ? '1 propuesta pendiente'
                : `${chat.pending} propuestas pendientes`}
            </span>
          )}
        </span>
      </span>
    </button>
  )
}

export default function CopilotChatList({
  selected,
  q,
  onOpen,
}: {
  selected: string | undefined
  q: string | undefined
  onOpen: (chat: string) => void
}) {
  const query = useQuery(copilotChatsQuery())
  if (query.isPending) {
    return (
      <div className="grid gap-1 px-3 py-2" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex items-center gap-3 px-3 py-2.5">
            <Skeleton className="size-10 rounded-full" />
            <div className="grid flex-1 gap-2">
              <Skeleton className="h-3.5 w-2/5" />
              <Skeleton className="h-3 w-4/5" />
            </div>
          </div>
        ))}
      </div>
    )
  }
  if (query.isError) {
    return <QueryErrorState error={query.error} onRetry={() => void query.refetch()} />
  }
  const items = q ? query.data.filter((c) => matches(c, q)) : query.data
  if (items.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center px-4">
        {q ? (
          <EmptyState
            icon={SearchX}
            title="Nada con esta búsqueda"
            description="Prueba con otro nombre."
          />
        ) : (
          <EmptyState
            icon={EmployeeIaIcon}
            title="Aún no hay conversaciones con el copiloto"
            description="Cuando alguien del equipo le escriba al copiloto por WhatsApp, su conversación aparecerá aquí."
          />
        )}
      </div>
    )
  }
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5 pt-1 pb-3 [scrollbar-gutter:stable]">
      <ul aria-label="Conversaciones con el copiloto" className="grid gap-px">
        {items.map((c) => (
          <li key={c.chat}>
            <CopilotChatRow chat={c} selected={c.chat === selected} onOpen={onOpen} />
          </li>
        ))}
      </ul>
    </div>
  )
}
