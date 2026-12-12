import type { InboxItem } from '@inmobiliaria/contracts'
import { useInfiniteQuery } from '@tanstack/react-query'
import { useVirtualizer } from '@tanstack/react-virtual'
import { Inbox, Loader2, SearchX } from 'lucide-react'
import { useEffect, useMemo, useRef } from 'react'
import { QueryErrorState } from '@/components/shared/query-error-state'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { Skeleton } from '@/components/ui/skeleton'
import { inboxListQuery, type ListFilters } from '../queries'
import { ChatRow } from './row-menu'

/*
 * Lista VIRTUALIZADA (solo se pintan las filas visibles + 6): miles de conversaciones se desplazan
 * igual que diez. Carga la página siguiente (cursor) al acercarse al final.
 */

const ROW_ESTIMATE = 76

function ListSkeleton() {
  return (
    <div className="grid gap-1 px-3 py-2" aria-hidden="true">
      {Array.from({ length: 7 }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: esqueleto estático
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

export function InboxList({
  filters,
  selectedId,
  onOpen,
  onOpenProfile,
  emptyAction,
}: {
  filters: ListFilters
  selectedId: string | undefined
  onOpen: (item: InboxItem) => void
  /** «Ver perfil del contacto» del menú de la fila. */
  onOpenProfile?: (item: InboxItem) => void
  /** Estado vacío sin filtros (p. ej. "Conecta un número de WhatsApp"). */
  emptyAction: React.ReactNode
}) {
  const query = useInfiniteQuery(inboxListQuery(filters))
  const { data, hasNextPage, isFetchingNextPage, fetchNextPage } = query
  // Los fijados (solo en la primera página) van arriba.
  const items = useMemo(
    () => [...(data?.pages[0]?.pinned ?? []), ...(data?.pages.flatMap((p) => p.items) ?? [])],
    [data],
  )
  const scroller = useRef<HTMLDivElement>(null)
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_ESTIMATE,
    getItemKey: (i) => items[i]?.conversationId ?? i,
    overscan: 6,
    paddingStart: 4,
    paddingEnd: 12,
  })
  const rows = virtualizer.getVirtualItems()
  const lastIndex = rows.at(-1)?.index ?? 0
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && lastIndex >= items.length - 5) void fetchNextPage()
  }, [lastIndex, items.length, hasNextPage, isFetchingNextPage, fetchNextPage])

  if (query.isPending) return <ListSkeleton />
  if (query.isError)
    return <QueryErrorState error={query.error} onRetry={() => void query.refetch()} />
  if (items.length === 0) {
    const filtered = !!(
      filters.f ||
      filters.q ||
      filters.channel ||
      filters.numberId ||
      filters.status ||
      filters.label
    )
    return (
      <div className="flex flex-1 items-center justify-center">
        {filtered ? (
          <EmptyState
            icon={SearchX}
            title="Nada con estos filtros"
            description="Prueba con otro filtro o busca por otro nombre."
          />
        ) : (
          <EmptyState
            icon={Inbox}
            title="Aún no hay conversaciones"
            description="Cuando un cliente escriba por WhatsApp, Instagram o Messenger aparecerá aquí."
            actions={emptyAction}
          />
        )}
      </div>
    )
  }

  return (
    <div
      ref={scroller}
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5 [scrollbar-gutter:stable]"
    >
      <ul
        aria-label="Conversaciones"
        className="relative w-full"
        style={{ height: virtualizer.getTotalSize() }}
      >
        {rows.map((r) => {
          const item = items[r.index]
          if (!item) return null
          return (
            <li
              key={r.key}
              data-index={r.index}
              ref={virtualizer.measureElement}
              className="absolute top-0 left-0 w-full py-px"
              style={{ transform: `translateY(${r.start}px)` }}
            >
              <ChatRow
                item={item}
                selected={item.conversationId === selectedId}
                onOpen={onOpen}
                onOpenProfile={onOpenProfile}
              />
            </li>
          )
        })}
      </ul>
      {isFetchingNextPage && (
        <div className="flex justify-center py-3">
          <Loader2
            className="size-4 animate-spin text-muted-foreground"
            aria-label="Cargando más"
          />
        </div>
      )}
      {hasNextPage && !isFetchingNextPage && (
        <div className="flex justify-center pb-3">
          <Button variant="ghost" size="sm" onClick={() => void fetchNextPage()}>
            Ver más conversaciones
          </Button>
        </div>
      )}
    </div>
  )
}
