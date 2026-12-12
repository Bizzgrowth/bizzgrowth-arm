import type { DataImport, ImportStatus } from '@inmobiliaria/contracts'
import { FileSpreadsheet, FileText, FolderOpen } from 'lucide-react'
import { RowActionsMenu } from '@/components/shared/row-actions-menu'
import { ActionContextMenu, tidyEntries } from '@/components/ui/action-menu'
import { Badge } from '@/components/ui/badge'
import { Card, CardHeader, CardTitle } from '@/components/ui/card'
import { formatRelative } from '@/features/properties/format'

export const STATUS_LABEL: Record<
  ImportStatus,
  { label: string; variant: 'soft' | 'success' | 'warning' | 'destructive' | 'outline' }
> = {
  uploaded: { label: 'Sin confirmar', variant: 'outline' },
  queued: { label: 'En cola', variant: 'soft' },
  processing: { label: 'Importando', variant: 'soft' },
  completed: { label: 'Terminada', variant: 'success' },
  failed: { label: 'Falló', variant: 'destructive' },
  cancelled: { label: 'Cancelada', variant: 'warning' },
}

/** Importaciones recientes de la entidad (retomar un borrador o ver un resultado). */
export function RecentImports({
  items,
  onOpen,
}: {
  items: DataImport[]
  onOpen: (imp: DataImport) => void
}) {
  return (
    <Card className="gap-2 pb-2">
      <CardHeader>
        <CardTitle>Importaciones recientes</CardTitle>
      </CardHeader>
      <ul className="grid">
        {items.map((imp) => {
          const st = STATUS_LABEL[imp.status]
          const Icon = imp.format === 'xlsx' ? FileSpreadsheet : FileText
          const entries = tidyEntries([
            {
              type: 'item',
              id: 'open',
              icon: <FolderOpen />,
              label: imp.status === 'uploaded' ? 'Retomar importación' : 'Ver resultado',
              onSelect: () => onOpen(imp),
            },
          ])
          return (
            <ActionContextMenu key={imp.id} entries={entries}>
              <li className="relative">
                <button
                  type="button"
                  onClick={() => onOpen(imp)}
                  className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 py-3 pr-14 pl-5 text-left transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none"
                >
                  <Icon className="size-5 text-muted-foreground" aria-hidden="true" />
                  <span className="grid min-w-0 gap-0.5">
                    <span className="truncate font-medium text-sm">{imp.fileName}</span>
                    <span className="truncate text-muted-foreground text-xs">
                      {imp.totalRows.toLocaleString('es-CO')} filas ·{' '}
                      {formatRelative(imp.createdAt)}
                      {imp.status === 'completed' &&
                        ` · ${imp.result.created.toLocaleString('es-CO')} creados`}
                    </span>
                  </span>
                  <span className="flex items-center gap-2">
                    <Badge variant={st.variant}>{st.label}</Badge>
                  </span>
                </button>
                <RowActionsMenu
                  entries={entries}
                  label={`Acciones de ${imp.fileName}`}
                  className="absolute top-1/2 right-3 -translate-y-1/2"
                />
              </li>
            </ActionContextMenu>
          )
        })}
      </ul>
    </Card>
  )
}
