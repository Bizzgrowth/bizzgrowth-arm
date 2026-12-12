import type { SpecialDate } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { CalendarCheck, CalendarDays, CalendarX, Pencil, Plus, Trash2 } from 'lucide-react'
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
import { cn } from '@/lib/utils'
import { listItem, spring } from '@/motion/presets'
import { specialDatesQuery, useDeleteSpecialDate } from '../api'
import { formatDayLong, formatHour } from '../format'
import { SpecialDateDialog } from './special-date-dialog'

/**
 * Fechas especiales de la inmobiliaria: días cerrados y aperturas con horario. Las ve el
 * equipo; las edita el admin (`settings:manage`).
 */
export function SpecialDatesSection() {
  const can = useContractPermission()
  const canEdit = can('settings:manage')
  const query = useQuery(specialDatesQuery)
  const remove = useDeleteSpecialDate()
  const [editing, setEditing] = useState<SpecialDate | null | undefined>(undefined)
  const [deleting, setDeleting] = useState<SpecialDate | null>(null)

  return (
    <SettingsSection
      title="Fechas especiales"
      description="Días en que no se reciben visitas (24 y 31 de diciembre) o aperturas con horario propio (un domingo de feria). Los festivos de Colombia se manejan en el Empleado IA (nodo Horario)."
      readOnly={!canEdit}
      contentClassName="px-0 sm:px-5"
      actions={
        canEdit && (
          <Button onClick={() => setEditing(null)}>
            <Plus />
            Nueva fecha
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
          icon={CalendarDays}
          title="Sin fechas especiales"
          description="Agrega los días de cierre o de apertura especial del año."
        />
      ) : (
        <ul className="grid gap-2" aria-label="Fechas especiales">
          <AnimatePresence initial={false}>
            {query.data.map((d) => {
              const Icon = d.kind === 'closed' ? CalendarX : CalendarCheck
              const entries = tidyEntries([
                canEdit && {
                  type: 'item',
                  id: 'edit',
                  icon: <Pencil />,
                  label: 'Editar',
                  onSelect: () => setEditing(d),
                },
                canEdit && { type: 'separator', id: 'sep-delete' },
                canEdit && {
                  type: 'item',
                  id: 'delete',
                  icon: <Trash2 />,
                  label: 'Eliminar',
                  destructive: true,
                  onSelect: () => setDeleting(d),
                },
              ])
              return (
                <ActionContextMenu key={d.date} entries={entries}>
                  <m.li
                    layout
                    variants={listItem}
                    initial="hidden"
                    animate="visible"
                    exit="exit"
                    transition={spring.layout}
                    className={cn(
                      'flex items-center gap-3 border-b px-5 py-3 last:border-b-0 sm:rounded-xl sm:border sm:px-4 sm:last:border-b',
                      !d.isActive && 'opacity-60',
                    )}
                  >
                    <span
                      className={cn(
                        'grid size-9 shrink-0 place-items-center rounded-lg',
                        d.kind === 'closed'
                          ? 'bg-destructive/10 text-destructive'
                          : 'bg-success/12 text-success',
                      )}
                      aria-hidden="true"
                    >
                      <Icon className="size-4" />
                    </span>
                    <div className="grid min-w-0 flex-1 gap-0.5">
                      <p className="flex flex-wrap items-center gap-2 font-medium text-sm first-letter:uppercase">
                        <span className="first-letter:uppercase">{formatDayLong(d.date)}</span>
                        {!d.isActive && <Badge variant="secondary">Desactivada</Badge>}
                      </p>
                      <p className="text-pretty text-muted-foreground text-xs">
                        {d.kind === 'closed'
                          ? 'Cerrado: sin visitas'
                          : `Apertura especial: ${formatHour(d.startTime ?? '')} – ${formatHour(d.endTime ?? '')}`}
                        {d.note ? ` · ${d.note}` : ''}
                      </p>
                    </div>
                    <RowActionsMenu entries={entries} label={`Acciones de ${d.date}`} />
                  </m.li>
                </ActionContextMenu>
              )
            })}
          </AnimatePresence>
        </ul>
      )}
      {canEdit && (
        <>
          <SpecialDateDialog
            value={editing ?? null}
            open={editing !== undefined}
            onOpenChange={(o) => !o && setEditing(undefined)}
          />
          <ConfirmDialog
            open={deleting !== null}
            onOpenChange={(o) => !o && setDeleting(null)}
            title="¿Eliminar esta fecha especial?"
            description="Ese día vuelve a usar el horario normal. Si solo quieres pausarla, desactívala."
            confirmLabel="Eliminar fecha"
            destructive
            loading={remove.isPending}
            onConfirm={() =>
              deleting && remove.mutate(deleting.date, { onSettled: () => setDeleting(null) })
            }
          />
        </>
      )}
    </SettingsSection>
  )
}
