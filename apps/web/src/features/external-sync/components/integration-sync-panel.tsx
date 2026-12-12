import {
  type ExternalSyncProvider,
  type ExternalSyncSummary,
  type IntegrationStatus,
  integrationStatusSchema,
} from '@inmobiliaria/contracts'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CloudUpload, RefreshCw } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { formatRelative } from '@/components/shared/formatters'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { syncToggleBody } from '@/features/settings/integration-body'
import { settingsKeys } from '@/features/settings/keys'
import { api } from '@/lib/api-client'
import { cn } from '@/lib/utils'
import { externalSyncKeys, syncSummaryQuery, usePublishAll } from '../queries'

type Counts = ExternalSyncSummary['counts']

const COUNT_LABELS: Record<ExternalSyncProvider, Record<keyof Counts, string>> = {
  wasi: { synced: 'publicadas', pending: 'pendientes', error: 'con error', removed: 'retiradas' },
  notion: {
    synced: 'registradas',
    pending: 'pendientes',
    error: 'con error',
    removed: 'archivadas',
  },
}

const DOT: Record<keyof Counts, string> = {
  synced: 'bg-success',
  pending: 'bg-warning',
  error: 'bg-destructive',
  removed: 'bg-muted-foreground/50',
}

/**
 * Sincronización de Wasi/Notion dentro de su tarjeta: interruptor de la automática, cuántas
 * propiedades hay en cada estado y "Publicar todo". Solo con credenciales propias.
 */
export function IntegrationSyncPanel({
  status,
  provider,
  canManage,
}: {
  status: IntegrationStatus
  provider: ExternalSyncProvider
  canManage: boolean
}) {
  const id = useId()
  const qc = useQueryClient()
  const [queued, setQueued] = useState<number | null>(null)
  const base = syncSummaryQuery(provider)
  // Tras "Publicar todo" se sigue el avance un minuto aunque aún no haya enlaces pendientes.
  const summary = useQuery(queued === null ? base : { ...base, refetchInterval: 4000 })
  const publish = usePublishAll(provider)
  useEffect(() => {
    if (queued === null) return
    const timer = setTimeout(() => setQueued(null), 60_000)
    return () => clearTimeout(timer)
  }, [queued])

  const toggle = useMutation({
    mutationFn: (on: boolean) =>
      api.put(
        `/v1/integrations/${provider}`,
        // Solo las claves del contrato: nunca reenviar lo guardado tal cual.
        syncToggleBody(provider, status.config, on),
        { schema: integrationStatusSchema },
      ),
    onSuccess: (s) => {
      qc.setQueryData<{ items: IntegrationStatus[] }>(settingsKeys.integrations.list(), (d) =>
        d ? { items: d.items.map((x) => (x.kind === s.kind ? s : x)) } : d,
      )
      qc.invalidateQueries({ queryKey: externalSyncKeys.all })
    },
  })

  const autoSync = toggle.isPending
    ? toggle.variables === true
    : status.config.sync_enabled === true
  const counts = summary.data?.counts
  const labels = COUNT_LABELS[provider]
  const order: (keyof Counts)[] = ['synced', 'pending', 'error', 'removed']
  const action = provider === 'wasi' ? 'Publicar todo' : 'Registrar todo'

  return (
    <section
      aria-label={`Sincronización con ${status.label}`}
      className="grid gap-3 rounded-xl border bg-muted/30 p-3"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="grid gap-0.5">
          <Label htmlFor={`${id}-auto`} className="font-medium text-sm">
            Sincronización automática
          </Label>
          <p className="text-muted-foreground text-xs">
            {autoSync
              ? 'Cada cambio de una propiedad se refleja en segundos.'
              : 'Apagada: solo se envía al pulsar el botón.'}
          </p>
        </div>
        <Switch
          id={`${id}-auto`}
          checked={autoSync}
          disabled={!canManage || toggle.isPending}
          onCheckedChange={(on) => toggle.mutate(on)}
        />
      </div>

      <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs" aria-label="Propiedades por estado">
        {order.map((k) => (
          <li key={k} className="flex items-center gap-1.5 tabular-nums">
            <span className={cn('size-1.5 rounded-full', DOT[k])} aria-hidden="true" />
            <span className="font-semibold">{counts ? counts[k] : '—'}</span>
            <span className="text-muted-foreground">{labels[k]}</span>
          </li>
        ))}
      </ul>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-muted-foreground text-xs" role="status">
          {queued !== null
            ? `${queued} ${queued === 1 ? 'propiedad en cola' : 'propiedades en cola'}`
            : summary.data?.lastSyncedAt
              ? `Último envío ${formatRelative(summary.data.lastSyncedAt)}`
              : 'Aún no se ha enviado nada'}
        </p>
        {canManage && (
          <Button
            size="sm"
            variant="outline"
            loading={publish.isPending}
            onClick={() => publish.mutate(undefined, { onSuccess: (r) => setQueued(r.queued) })}
          >
            {!publish.isPending && (provider === 'wasi' ? <CloudUpload /> : <RefreshCw />)}
            {action}
          </Button>
        )}
      </div>
    </section>
  )
}
