import { isRedacted } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { ArchiveRestore, Trash2 } from 'lucide-react'
import { formatPhone, formatRelative } from '@/components/shared/formatters'
import { RowActionsMenu } from '@/components/shared/row-actions-menu'
import { ActionContextMenu, tidyEntries } from '@/components/ui/action-menu'
import { EmptyState } from '@/components/ui/empty-state'
import { SettingsSection } from '@/features/settings/components/settings-section'
import { deletedQuery, useRestoreChat } from '../tools-api'

/*
 * Chats eliminados (solo admin): "Eliminar chat" es un borrado lógico y auditado; aquí se
 * recuperan. El borrado real de datos es la supresión por solicitud del titular (Ley 1581).
 */
export function DeletedChatsSection() {
  const list = useQuery(deletedQuery())
  const restore = useRestoreChat()
  const items = list.data ?? []
  return (
    <SettingsSection
      title="Chats eliminados"
      description="Lo que el equipo eliminó de la bandeja. Recupéralo si fue un error; los datos del cliente no se borraron."
    >
      {items.length === 0 ? (
        <EmptyState icon={Trash2} title="No hay chats eliminados" />
      ) : (
        <ul className="grid gap-2">
          {items.map((c) => {
            const who =
              c.name ?? (c.phone && !isRedacted(c.phone) ? formatPhone(c.phone) : 'Cliente')
            const entries = tidyEntries([
              {
                type: 'item',
                id: 'restore',
                icon: <ArchiveRestore />,
                label: 'Recuperar',
                disabled: restore.isPending,
                onSelect: () => restore.mutate(c.conversationId),
              },
            ])
            return (
              <ActionContextMenu key={c.conversationId} entries={entries}>
                <li className="flex flex-wrap items-center gap-3 rounded-xl border bg-card px-4 py-3">
                  <div className="grid min-w-0 flex-1 gap-0.5">
                    <p className="truncate font-medium text-sm">
                      {c.name ??
                        (c.phone && !isRedacted(c.phone) ? formatPhone(c.phone) : 'Cliente')}
                    </p>
                    <p className="text-muted-foreground text-xs">
                      Eliminado {formatRelative(c.deletedAt)}
                      {c.deletedByName ? ` por ${c.deletedByName}` : ''}
                    </p>
                  </div>
                  <RowActionsMenu
                    entries={entries}
                    label={`Acciones de ${who}`}
                    className="-my-1 -mr-2"
                  />
                </li>
              </ActionContextMenu>
            )
          })}
        </ul>
      )}
    </SettingsSection>
  )
}
