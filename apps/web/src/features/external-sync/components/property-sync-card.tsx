import {
  EXTERNAL_SYNC_PROVIDER_LABELS,
  type ExternalSyncStatus,
  type PropertySyncItem,
} from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { Building2, ExternalLink, NotebookText, RefreshCw } from 'lucide-react'
import { formatRelative } from '@/components/shared/formatters'
import { RowActionsMenu } from '@/components/shared/row-actions-menu'
import { ActionContextMenu, tidyEntries } from '@/components/ui/action-menu'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { SimpleTooltip } from '@/components/ui/tooltip'
import { propertySyncQuery, syncStatusLabel, useSyncPropertyNow } from '../queries'

const VARIANT: Record<ExternalSyncStatus, 'success' | 'warning' | 'destructive' | 'secondary'> = {
  synced: 'success',
  pending: 'warning',
  error: 'destructive',
  removed: 'secondary',
}

const ICON = { wasi: Building2, notion: NotebookText } as const

/**
 * Ficha de la propiedad (solo `integrations:manage`): estado discreto en Wasi y en Notion,
 * con "Reintentar"/"Sincronizar" y el enlace a la ficha externa. Sin integraciones propias y
 * sin historial, no se muestra.
 */
export function PropertySyncCard({ propertyId }: { propertyId: string }) {
  const query = useQuery(propertySyncQuery(propertyId))
  const sync = useSyncPropertyNow(propertyId)
  const items = (query.data?.items ?? []).filter((i) => i.configured || i.status !== null)
  if (items.length === 0) return null
  const canSync = items.some((i) => i.configured)

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle>Publicación externa</CardTitle>
        {canSync && (
          <SimpleTooltip label="Sincronizar ahora">
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Sincronizar ahora"
              loading={sync.isPending}
              onClick={() => sync.mutate()}
            >
              {!sync.isPending && <RefreshCw />}
            </Button>
          </SimpleTooltip>
        )}
      </CardHeader>
      <CardContent>
        <ul className="grid gap-3">
          {items.map((item) => (
            <SyncRow
              key={item.provider}
              item={item}
              onRetry={item.configured ? () => sync.mutate() : undefined}
              retrying={sync.isPending}
            />
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}

function SyncRow({
  item,
  onRetry,
  retrying,
}: {
  item: PropertySyncItem
  onRetry?: () => void
  retrying: boolean
}) {
  const Icon = ICON[item.provider]
  const name = EXTERNAL_SYNC_PROVIDER_LABELS[item.provider]
  const when = item.syncedAt ?? item.updatedAt
  // Con error, la fecha útil es la del último intento (no "Sincronizado", que contradice el estado).
  const failedAt = item.status === 'error' ? item.updatedAt : null
  const entries = tidyEntries([
    !!item.externalUrl &&
      item.status === 'synced' && {
        type: 'item',
        id: 'open',
        icon: <ExternalLink />,
        label: `Abrir en ${name}`,
        render: (content) => (
          <a href={item.externalUrl ?? undefined} target="_blank" rel="noopener noreferrer">
            {content}
          </a>
        ),
      },
    !!onRetry && {
      type: 'item',
      id: 'sync',
      icon: <RefreshCw />,
      label: item.status === 'error' ? 'Reintentar' : 'Sincronizar ahora',
      disabled: retrying,
      onSelect: onRetry,
    },
  ])
  return (
    <ActionContextMenu entries={entries}>
      <li className="grid gap-1.5">
        <div className="flex items-center gap-2.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
            <Icon className="size-4" aria-hidden="true" />
          </span>
          <div className="grid min-w-0 flex-1 gap-0.5">
            {item.externalUrl && item.status === 'synced' ? (
              <a
                href={item.externalUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Abrir en ${name}`}
                className="inline-flex w-fit items-center gap-1 rounded-sm font-medium text-sm underline-offset-4 transition-colors hover:text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring"
              >
                {name}
                <ExternalLink className="size-3.5 text-muted-foreground" aria-hidden="true" />
              </a>
            ) : (
              <span className="font-medium text-sm">{name}</span>
            )}
            <span className="text-muted-foreground text-xs leading-snug">
              {!item.configured
                ? 'Integración desactivada'
                : failedAt
                  ? `Último intento ${formatRelative(failedAt)}`
                  : when
                    ? `Sincronizado ${formatRelative(when)}`
                    : item.autoSync
                      ? 'Se envía al guardar cambios'
                      : 'Sincronización automática apagada'}
            </span>
          </div>
          <Badge variant={item.status ? VARIANT[item.status] : 'outline'}>
            {syncStatusLabel(item.provider, item.status)}
          </Badge>
          <RowActionsMenu entries={entries} label={`Acciones de ${name}`} className="-mr-1.5" />
        </div>
        {item.status === 'error' && item.lastError && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-destructive/8 px-3 py-2">
            <p className="min-w-0 flex-1 text-destructive text-xs leading-relaxed">
              {item.lastError}
            </p>
            {onRetry && (
              <Button
                size="sm"
                variant="outline"
                className="h-7"
                loading={retrying}
                onClick={onRetry}
              >
                Reintentar
              </Button>
            )}
          </div>
        )}
      </li>
    </ActionContextMenu>
  )
}
