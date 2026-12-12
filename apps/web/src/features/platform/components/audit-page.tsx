import type { PlatformAuditEntry } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { Building2, Inbox, ScrollText, SearchX } from 'lucide-react'
import { formatDateTime, formatRelative } from '@/components/shared/formatters'
import { PaginationBar } from '@/components/shared/pagination-bar'
import { SegmentedControl } from '@/components/shared/segmented-control'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { Skeleton } from '@/components/ui/skeleton'
import { cn, initials } from '@/lib/utils'
import { auditListQuery } from '../api'
import { platformActionLabel } from '../labels'
import type { AuditSearch } from '../search'

type Scope = 'all' | 'partner_request.' | 'tenant.'
const SCOPES = [
  { value: 'all' as Scope, label: 'Todo' },
  { value: 'partner_request.' as Scope, label: 'Solicitudes', icon: Inbox },
  { value: 'tenant.' as Scope, label: 'Inmobiliarias', icon: Building2 },
] as const

/** Auditoría de las acciones de plataforma (`audit_log` con actor `platform`). */
export function AuditPage() {
  const search = useSearch({ from: '/_app/plataforma/auditoria' })
  const navigate = useNavigate({ from: '/plataforma/auditoria' })
  const { data, isPending, isError, error, refetch, isPlaceholderData } = useQuery(
    auditListQuery(search),
  )
  const setSearch = (patch: Partial<AuditSearch>) =>
    void navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true, resetScroll: false })

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <PageHeader
        eyebrow="Consola de plataforma"
        title="Auditoría"
        description="Cada acción de la plataforma queda registrada (solo inserción, encadenada con hash): quién, cuándo y sobre qué inmobiliaria o solicitud."
        actions={
          <SegmentedControl
            label="Filtrar por tipo"
            value={(search.action as Scope | undefined) ?? 'all'}
            options={SCOPES}
            onChange={(v) => setSearch({ action: v === 'all' ? undefined : v, page: undefined })}
          />
        }
      />
      {isError ? (
        <Card className="py-0">
          <EmptyState
            icon={SearchX}
            title="No se pudo cargar la auditoría"
            description={error.message}
            actions={
              <Button variant="outline" onClick={() => void refetch()}>
                Reintentar
              </Button>
            }
          />
        </Card>
      ) : isPending ? (
        <Card className="gap-0 divide-y py-0" aria-busy="true">
          {Array.from({ length: 8 }, (_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: placeholders estáticos
            <div key={i} className="grid gap-2 px-5 py-4">
              <Skeleton className="h-4 w-1/2" />
              <Skeleton className="h-3 w-1/3" />
            </div>
          ))}
        </Card>
      ) : data.items.length === 0 ? (
        <Card className="py-0">
          <EmptyState
            icon={ScrollText}
            title="Sin acciones registradas"
            description="Aquí aparecerán los cambios de estado, aprobaciones, suspensiones y publicaciones."
          />
        </Card>
      ) : (
        <Card
          className={cn(
            'gap-0 overflow-hidden py-0 transition-opacity duration-200',
            isPlaceholderData && 'opacity-60',
          )}
        >
          <ol className="divide-y" aria-label="Acciones de plataforma">
            {data.items.map((e) => (
              <AuditRow key={e.id} entry={e} />
            ))}
          </ol>
        </Card>
      )}
      {data && data.items.length > 0 && (
        <PaginationBar
          page={data.page}
          pageSize={data.pageSize}
          total={data.total}
          totalPages={data.totalPages}
          noun="acciones"
          onPageChange={(page) => setSearch({ page: page > 1 ? page : undefined })}
        />
      )}
    </div>
  )
}

function detailOf(e: PlatformAuditEntry): string | null {
  const d = e.diff ?? {}
  if (e.action === 'partner_request.status_changed' && typeof d.to === 'string') {
    const labels: Record<string, string> = {
      new: 'nueva',
      contacted: 'contactada',
      rejected: 'rechazada',
      approved: 'aprobada',
    }
    return `→ ${labels[d.to] ?? d.to}`
  }
  if (e.action === 'tenant.suspended' && typeof d.reason === 'string') return d.reason
  if (e.action === 'partner_request.approved' && typeof d.adminEmail === 'string') {
    return `Invitación a ${d.adminEmail}`
  }
  return null
}

function AuditRow({ entry: e }: { entry: PlatformAuditEntry }) {
  const detail = detailOf(e)
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-1 px-4 py-3.5 sm:px-5">
      <div className="grid min-w-0 gap-1">
        <span className="font-medium text-sm">{platformActionLabel(e.action)}</span>
        <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-muted-foreground text-xs">
          {e.tenant ? (
            <span className="inline-flex min-w-0 items-center gap-1">
              <Building2 className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{e.tenant.name}</span>
            </span>
          ) : (
            e.request && (
              <span className="inline-flex min-w-0 items-center gap-1">
                <Inbox className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{e.request.companyName}</span>
              </span>
            )
          )}
          {e.actor && (
            <span className="inline-flex min-w-0 items-center gap-1">
              <Avatar className="size-5 shrink-0">
                {e.actor.avatarUrl && <AvatarImage src={e.actor.avatarUrl} alt="" />}
                <AvatarFallback className="text-[0.5rem]">
                  {initials(e.actor.fullName)}
                </AvatarFallback>
              </Avatar>
              <span className="truncate">{e.actor.fullName}</span>
            </span>
          )}
          {detail && <span className="min-w-0 break-words">{detail}</span>}
        </span>
      </div>
      <time
        dateTime={e.createdAt}
        title={formatDateTime(e.createdAt)}
        className="whitespace-nowrap text-muted-foreground text-xs tabular-nums"
      >
        {formatRelative(e.createdAt)}
      </time>
    </li>
  )
}
