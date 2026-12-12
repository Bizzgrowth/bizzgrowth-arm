import type { VisitSchedule } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { Building, Pencil, Plus, Trash2 } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { useState } from 'react'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { QueryErrorState } from '@/components/shared/query-error-state'
import { RowActionsMenu } from '@/components/shared/row-actions-menu'
import { useContractPermission } from '@/components/shared/use-contract-permission'
import { ActionContextMenu, tidyEntries } from '@/components/ui/action-menu'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { SettingsSection, TabSkeleton } from '@/features/settings/components/settings-section'
import { listItem, spring } from '@/motion/presets'
import { useDeleteVisitSchedule, visitSchedulesQuery } from '../api'
import { summarizeWeek } from '../format'
import { VisitScheduleDialog } from './visit-schedule-dialog'

/**
 * Horarios de visita por inmueble o proyecto: crear, editar, desactivar y borrar. Cada uno
 * lo comparten varias propiedades (las unidades de un edificio con su sala de ventas).
 */
export function VisitSchedulesSection() {
  const can = useContractPermission()
  const canEdit = can('properties:write')
  const query = useQuery(visitSchedulesQuery)
  const remove = useDeleteVisitSchedule()
  const [editing, setEditing] = useState<VisitSchedule | null | undefined>(undefined)
  const [deleting, setDeleting] = useState<VisitSchedule | null>(null)

  return (
    <SettingsSection
      title="Horarios de visita por inmueble o proyecto"
      description="Para salas de ventas, apartamentos modelo o edificios que solo abren ciertos días. Las propiedades sin horario propio usan el del equipo."
      readOnly={!canEdit}
      contentClassName="px-0 sm:px-5"
      actions={
        canEdit && (
          <Button onClick={() => setEditing(null)}>
            <Plus />
            Nuevo horario
          </Button>
        )
      }
    >
      {query.isPending ? (
        <TabSkeleton bare rows={2} />
      ) : query.isError ? (
        <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
      ) : query.data.length === 0 ? (
        <EmptyState
          titleAs="h4"
          icon={Building}
          title="Todas las propiedades usan el horario del equipo"
          description="Crea un horario si una sala de ventas o un inmueble solo recibe visitas ciertos días."
        />
      ) : (
        <ul className="grid gap-2" aria-label="Horarios de visita">
          <AnimatePresence initial={false}>
            {query.data.map((s) => {
              const entries = tidyEntries([
                canEdit && {
                  type: 'item',
                  id: 'edit',
                  icon: <Pencil />,
                  label: 'Editar',
                  onSelect: () => setEditing(s),
                },
                canEdit && { type: 'separator', id: 'sep-delete' },
                canEdit && {
                  type: 'item',
                  id: 'delete',
                  icon: <Trash2 />,
                  label: 'Eliminar',
                  destructive: true,
                  onSelect: () => setDeleting(s),
                },
              ])
              return (
                <ActionContextMenu key={s.id} entries={entries}>
                  <m.li
                    layout
                    variants={listItem}
                    initial="hidden"
                    animate="visible"
                    exit="exit"
                    transition={spring.layout}
                    className="flex flex-col gap-3 border-b px-5 py-3.5 last:border-b-0 sm:rounded-xl sm:border sm:px-4 sm:last:border-b md:flex-row md:items-center"
                  >
                    <div className="grid min-w-0 flex-1 gap-1">
                      <p className="flex flex-wrap items-center gap-2 font-medium text-sm">
                        <span className="truncate">{s.name}</span>
                        {!s.isActive && <Badge variant="secondary">Desactivado</Badge>}
                      </p>
                      <p className="text-muted-foreground text-xs">
                        {summarizeWeek(s.slots).join(' · ')}
                      </p>
                      <p className="truncate text-muted-foreground text-xs">
                        {s.properties.length === 0
                          ? 'Sin propiedades asignadas'
                          : `${s.properties.length} propiedad(es): ${s.properties.map((p) => p.title).join(', ')}`}
                      </p>
                    </div>
                    <RowActionsMenu entries={entries} label={`Acciones de ${s.name}`} />
                  </m.li>
                </ActionContextMenu>
              )
            })}
          </AnimatePresence>
        </ul>
      )}
      {canEdit && (
        <>
          <VisitScheduleDialog
            schedule={editing ?? null}
            open={editing !== undefined}
            onOpenChange={(o) => !o && setEditing(undefined)}
          />
          <ConfirmDialog
            open={deleting !== null}
            onOpenChange={(o) => !o && setDeleting(null)}
            title={`¿Eliminar «${deleting?.name ?? ''}»?`}
            description="Sus propiedades vuelven a usar el horario del equipo. Si solo quieres pausarlo, desactívalo."
            confirmLabel="Eliminar horario"
            destructive
            loading={remove.isPending}
            onConfirm={() =>
              deleting && remove.mutate(deleting.id, { onSettled: () => setDeleting(null) })
            }
          />
        </>
      )}
    </SettingsSection>
  )
}
