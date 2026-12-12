import {
  WEBHOOK_DELIVERY_STATUS_LABELS,
  type WebhookDelivery,
  type WebhookEndpoint,
  webhookDeliverySchema,
} from '@inmobiliaria/contracts'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { History, RotateCcw, Send } from 'lucide-react'
import { useState } from 'react'
import { formatDateTime, formatRelative } from '@/components/shared/formatters'
import { PaginationBar } from '@/components/shared/pagination-bar'
import { QueryErrorState } from '@/components/shared/query-error-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DataToolbar } from '@/components/ui/data-toolbar'
import { EmptyState } from '@/components/ui/empty-state'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { api } from '@/lib/api-client'
import { cn } from '@/lib/utils'
import { deliveriesSchema, deliveryVariant, eventLabel, webhookKeys } from './queries'

// --- Historial de entregas -----------------------------------------------------------------

const STATUS_FILTERS = ['all', 'succeeded', 'retrying', 'dead', 'pending'] as const
type StatusFilter = (typeof STATUS_FILTERS)[number]
const FILTER_LABELS: Record<StatusFilter, string> = {
  all: 'Todos los estados',
  ...WEBHOOK_DELIVERY_STATUS_LABELS,
}

export function DeliveriesSheet({
  endpoint,
  canManage,
  onClose,
}: {
  endpoint: WebhookEndpoint | null
  canManage: boolean
  onClose: () => void
}) {
  return (
    <Sheet open={endpoint !== null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full max-w-2xl overflow-y-auto sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>Historial de entregas</SheetTitle>
          <SheetDescription className="break-all font-mono text-xs">
            {endpoint?.url}
          </SheetDescription>
        </SheetHeader>
        <div className="px-5 pb-6">
          {endpoint && (
            <DeliveriesList key={endpoint.id} endpoint={endpoint} canManage={canManage} />
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}

function DeliveriesList({
  endpoint,
  canManage,
}: {
  endpoint: WebhookEndpoint
  canManage: boolean
}) {
  const qc = useQueryClient()
  const [status, setStatus] = useState<StatusFilter>('all')
  const [page, setPage] = useState(1)
  const filters = { status, page }
  const query = useQuery({
    queryKey: webhookKeys.deliveries(endpoint.id, filters),
    queryFn: ({ signal }) =>
      api.get(`/v1/webhook-endpoints/${endpoint.id}/deliveries`, {
        query: { page, pageSize: 20, ...(status === 'all' ? {} : { status }) },
        schema: deliveriesSchema,
        signal,
      }),
    placeholderData: keepPreviousData,
  })
  const retry = useMutation({
    mutationFn: (d: WebhookDelivery) =>
      api.post(`/v1/webhook-endpoints/${endpoint.id}/deliveries/${d.id}/retry`, undefined, {
        schema: webhookDeliverySchema,
      }),
    meta: { successMessage: 'Reenvío en cola: sale en unos segundos' },
    onSuccess: () => void qc.invalidateQueries({ queryKey: webhookKeys.all }),
  })

  return (
    <div className="grid gap-4">
      <DataToolbar
        label="Filtros del historial"
        filters={
          <Select
            value={status}
            onValueChange={(v) => {
              setStatus(v as StatusFilter)
              setPage(1)
            }}
          >
            <SelectTrigger aria-label="Estado de la entrega">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STATUS_FILTERS.map((s) => (
                <SelectItem key={s} value={s}>
                  {FILTER_LABELS[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
        view={
          <Button
            variant="outline"
            size="icon"
            aria-label="Actualizar historial"
            onClick={() => void query.refetch()}
          >
            <RotateCcw className={cn(query.isFetching && 'animate-spin')} />
          </Button>
        }
      />
      {query.isPending ? (
        <div className="grid gap-2">
          {Array.from({ length: 3 }, (_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: placeholders estáticos
            <Skeleton key={i} className="h-16 rounded-xl" />
          ))}
        </div>
      ) : query.isError ? (
        <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
      ) : query.data.items.length === 0 ? (
        <EmptyState
          titleAs="h3"
          icon={History}
          title="Sin entregas"
          description={
            status === 'all'
              ? 'Aquí verás cada envío: estado, código HTTP, intentos y duración.'
              : 'Ninguna entrega con ese estado.'
          }
        />
      ) : (
        <>
          <ul className="grid gap-2" aria-label="Entregas">
            {query.data.items.map((d) => (
              <li key={d.id} className="grid gap-2 rounded-xl border p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={deliveryVariant[d.status]}>
                    {WEBHOOK_DELIVERY_STATUS_LABELS[d.status]}
                  </Badge>
                  <span className="font-medium">{eventLabel(d.eventType)}</span>
                  <code className="text-muted-foreground text-xs">{d.eventType}</code>
                  <span className="ml-auto text-muted-foreground text-xs">
                    {formatDateTime(d.createdAt)}
                  </span>
                </div>
                <p className="flex flex-wrap gap-x-3 gap-y-1 text-muted-foreground text-xs">
                  <span>{d.responseStatus ? `HTTP ${d.responseStatus}` : 'Sin respuesta'}</span>
                  {d.durationMs !== null && <span>{d.durationMs} ms</span>}
                  <span>
                    {d.attempts} {d.attempts === 1 ? 'intento' : 'intentos'}
                  </span>
                  {d.nextAttemptAt && (
                    <span>Próximo intento {formatRelative(d.nextAttemptAt)}</span>
                  )}
                  {!d.payloadAvailable && <span>Cuerpo ya no disponible</span>}
                </p>
                {d.lastError && d.status !== 'succeeded' && (
                  <p className="text-destructive text-xs">{d.lastError}</p>
                )}
                {canManage &&
                  (d.status === 'dead' || d.status === 'succeeded') &&
                  d.payloadAvailable &&
                  endpoint.status === 'active' && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="justify-self-start"
                      loading={retry.isPending && retry.variables?.id === d.id}
                      onClick={() => retry.mutate(d)}
                    >
                      <Send />
                      Reenviar
                    </Button>
                  )}
              </li>
            ))}
          </ul>
          <PaginationBar
            page={query.data.page}
            pageSize={query.data.pageSize}
            total={query.data.total}
            totalPages={query.data.totalPages}
            onPageChange={setPage}
            noun="entregas"
          />
        </>
      )}
    </div>
  )
}
