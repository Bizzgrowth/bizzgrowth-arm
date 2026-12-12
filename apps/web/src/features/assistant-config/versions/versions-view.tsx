import type { AssistantState, AssistantVersionSummary } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { CircleDot, History, RotateCcw, Send, Sprout } from 'lucide-react'
import { useState } from 'react'
import { formatDateTime } from '@/components/shared/formatters'
import { PaginationBar } from '@/components/shared/pagination-bar'
import { QueryErrorState } from '@/components/shared/query-error-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { assistantVersionQuery, assistantVersionsQuery } from '../api'
import { DiffList } from './diff-list'
import { RestoreDialog } from './restore-dialog'

/**
 * Historial de versiones (inmutables): autor, fecha y nota; al elegir una, sus diferencias con la
 * publicada en lenguaje del panel y «Restaurar» (llevar al borrador o publicarla de nuevo).
 */
export function VersionsView({ state }: { state: AssistantState }) {
  const [page, setPage] = useState(1)
  const list = useQuery(assistantVersionsQuery(page))
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const items = list.data?.items ?? []
  const selected = items.find((v) => v.id === selectedId) ?? items[0] ?? null

  if (list.isError) return <QueryErrorState error={list.error} onRetry={() => list.refetch()} />
  return (
    <div className="grid grid-cols-1 gap-5 ac-versions-grid">
      <section aria-labelledby="versions-title" className="grid content-start gap-3">
        <h3 id="versions-title" className="flex items-center gap-2 font-semibold text-sm">
          <History className="size-4 text-muted-foreground" aria-hidden="true" />
          Versiones publicadas
        </h3>
        {list.isPending ? (
          <div className="grid gap-2">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-20 rounded-xl" />
            ))}
          </div>
        ) : (
          <ol className="grid gap-2">
            {items.map((v) => (
              <li key={v.id}>
                <VersionRow
                  version={v}
                  selected={selected?.id === v.id}
                  onSelect={() => setSelectedId(v.id)}
                />
              </li>
            ))}
          </ol>
        )}
        {list.data && list.data.totalPages > 1 && (
          <PaginationBar
            page={page}
            totalPages={list.data.totalPages}
            total={list.data.total}
            pageSize={list.data.pageSize}
            onPageChange={setPage}
          />
        )}
      </section>
      {selected && <VersionDetail key={selected.id} version={selected} state={state} />}
    </div>
  )
}

const SOURCE: Record<AssistantVersionSummary['source'], { label: string; icon: typeof Send }> = {
  seed: { label: 'Inicial', icon: Sprout },
  publish: { label: 'Publicada', icon: Send },
  restore: { label: 'Restaurada', icon: RotateCcw },
}

function VersionRow({
  version: v,
  selected,
  onSelect,
}: {
  version: AssistantVersionSummary
  selected: boolean
  onSelect: () => void
}) {
  const Icon = SOURCE[v.source].icon
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={cn(
        'grid w-full gap-1 rounded-xl border bg-card p-3 text-left outline-none transition-[border-color,box-shadow] duration-200',
        'hover:border-ring/40 focus-visible:ring-[3px] focus-visible:ring-ring/30',
        selected && 'border-primary/50 shadow-sm ring-1 ring-primary/30',
      )}
    >
      <span className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 font-semibold text-sm">
          <Icon className="size-3.5 text-muted-foreground" aria-hidden="true" />
          Versión {v.number}
        </span>
        {v.isPublished ? (
          <Badge variant="success">
            <CircleDot />
            En uso
          </Badge>
        ) : v.source === 'restore' && v.restoredFromNumber ? (
          <Badge variant="secondary">Copia de la v{v.restoredFromNumber}</Badge>
        ) : null}
      </span>
      <span className="line-clamp-2 text-sm">{v.note}</span>
      <span className="text-[0.72rem] text-muted-foreground">
        {v.createdBy?.fullName ?? 'Sistema'} · {formatDateTime(v.createdAt)}
      </span>
    </button>
  )
}

function VersionDetail({
  version,
  state,
}: {
  version: AssistantVersionSummary
  state: AssistantState
}) {
  const publishedId = state.published?.id
  const against = version.isPublished ? undefined : publishedId
  const detail = useQuery(assistantVersionQuery(version.id, against))
  const [restore, setRestore] = useState<'draft' | 'publish' | null>(null)
  const title = version.isPublished
    ? `Qué cambió en la versión ${version.number}`
    : `Qué cambiaría al volver a ella (frente a la v${state.published?.number ?? '–'} en uso)`
  return (
    <section
      aria-labelledby="version-detail"
      className="grid content-start gap-4 rounded-2xl border bg-card p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <h3 id="version-detail" className="font-semibold">
            Versión {version.number}
          </h3>
          <p className="text-muted-foreground text-sm">«{version.note}»</p>
          <p className="text-muted-foreground text-xs">
            {version.createdBy?.fullName ?? 'Sistema'} · {formatDateTime(version.createdAt)}
          </p>
        </div>
        {!version.isPublished && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => setRestore('draft')}>
              Llevar al borrador
            </Button>
            <Button size="sm" onClick={() => setRestore('publish')}>
              <RotateCcw />
              Volver a esta versión
            </Button>
          </div>
        )}
      </div>
      <div className="grid gap-2">
        <h4 className="font-medium text-muted-foreground text-xs uppercase tracking-wider">
          {title}
        </h4>
        {detail.isPending ? (
          <Skeleton className="h-28 rounded-xl" />
        ) : detail.isError ? (
          <QueryErrorState error={detail.error} onRetry={() => detail.refetch()} />
        ) : (
          <DiffList
            diff={detail.data.diff}
            empty={
              detail.data.against
                ? 'Es igual a la versión con la que se compara.'
                : 'Primera versión: la configuración inicial del Empleado IA.'
            }
          />
        )}
      </div>
      <RestoreDialog
        mode={restore}
        version={version}
        state={state}
        onClose={() => setRestore(null)}
      />
    </section>
  )
}
