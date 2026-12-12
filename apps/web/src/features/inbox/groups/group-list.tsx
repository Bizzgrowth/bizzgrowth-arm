import type { InboxGroupItem } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { SearchX, UsersRound } from 'lucide-react'
import { memo } from 'react'
import { EmployeeIaIcon } from '@/components/shared/employee-ia-icon'

import { QueryErrorState } from '@/components/shared/query-error-state'
import { EmptyState } from '@/components/ui/empty-state'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { listTime } from '../labels'
import { groupsQuery } from './api'
import { GroupAvatar, groupTitle } from './group-avatar'

/*
 * Lista de la Bandeja › «Grupos»: los grupos de WhatsApp donde está la línea (como en
 * WhatsApp): avatar del grupo, nombre, último mensaje con su autor y tipo («Ana: 🎤 Nota de voz»),
 * hora y cuántos sin leer. Los del copiloto llevan su insignia (solo administradores). La búsqueda
 * de la Bandeja filtra por el nombre del grupo.
 */

function previewOf(item: InboxGroupItem): string {
  const last = item.lastMessage
  if (!last) return 'Sin mensajes'
  const who = last.fromLine ? 'Tú' : last.authorName
  return who ? `${who}: ${last.preview}` : last.preview
}

const GroupRow = memo(function GroupRow({
  item,
  selected,
  onOpen,
}: {
  item: InboxGroupItem
  selected: boolean
  onOpen: (id: string) => void
}) {
  const unread = item.unreadCount > 0
  return (
    <button
      type="button"
      onClick={() => onOpen(item.conversationId)}
      aria-current={selected ? 'true' : undefined}
      data-group-row={item.conversationId}
      className={cn(
        'relative flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left outline-none transition-colors duration-150',
        'hover:bg-accent/70 focus-visible:ring-2 focus-visible:ring-ring/50',
        selected && 'bg-primary/8 hover:bg-primary/10 dark:bg-primary/14',
      )}
    >
      {selected && (
        <span
          aria-hidden="true"
          className="absolute inset-y-2 left-0 w-[3px] rounded-full bg-primary"
        />
      )}
      <GroupAvatar id={item.group.id} name={item.group.name} />
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="flex min-w-0 items-baseline gap-2">
          <span
            className={cn(
              'truncate text-[0.9375rem] leading-tight',
              unread ? 'font-semibold text-foreground' : 'font-medium text-foreground/90',
            )}
          >
            {groupTitle(item.group.name)}
          </span>
          {item.lastMessage && (
            <time
              dateTime={item.lastMessage.at}
              className={cn(
                'ml-auto shrink-0 text-xs tabular-nums',
                unread ? 'font-semibold text-primary' : 'text-muted-foreground',
              )}
            >
              {listTime(item.lastMessage.at)}
            </time>
          )}
        </span>
        <span className="flex min-w-0 items-center gap-1.5">
          <span
            className={cn(
              'truncate text-sm',
              unread ? 'text-foreground/85' : 'text-muted-foreground',
            )}
          >
            {previewOf(item)}
          </span>
          {unread && (
            <span className="ml-auto inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 font-semibold text-[0.6875rem] text-primary-foreground tabular-nums">
              {item.unreadCount >= 99 ? '99+' : item.unreadCount}
              <span className="sr-only"> sin leer</span>
            </span>
          )}
        </span>
        {item.copilot && (
          <span className="mt-1 flex min-w-0 items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-md bg-gold/16 px-1.5 py-0.5 font-medium text-[0.6875rem] text-gold-foreground dark:bg-gold/20 dark:text-gold">
              <EmployeeIaIcon className="size-3" aria-hidden="true" />
              Grupo del copiloto
            </span>
          </span>
        )}
      </span>
    </button>
  )
})

function ListSkeleton() {
  return (
    <div className="grid gap-1 px-3 py-2" aria-hidden="true">
      {[0, 1, 2, 3].map((i) => (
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

export default function GroupList({
  selected,
  q,
  onOpen,
}: {
  selected: string | undefined
  q: string | undefined
  onOpen: (id: string) => void
}) {
  const query = useQuery(groupsQuery(q))
  if (query.isPending) return <ListSkeleton />
  if (query.isError) {
    return (
      <div className="p-3">
        <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
      </div>
    )
  }
  const items = query.data.items
  if (items.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center px-4 py-10">
        {q ? (
          <EmptyState
            icon={SearchX}
            title="Ningún grupo coincide"
            description="Prueba con otra parte del nombre del grupo."
          />
        ) : (
          <EmptyState
            icon={UsersRound}
            title="Aún no hay grupos"
            description="Cuando alguien escriba en un grupo de WhatsApp donde está tu línea, aparecerá aquí."
          />
        )}
      </div>
    )
  }
  return (
    <nav aria-label="Grupos de WhatsApp" className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-3">
      <ul className="grid gap-0.5">
        {items.map((item) => (
          <li key={item.conversationId}>
            <GroupRow item={item} selected={item.conversationId === selected} onOpen={onOpen} />
          </li>
        ))}
      </ul>
    </nav>
  )
}
