import type { InboxItem } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Check, Tags } from 'lucide-react'
import type { ReactNode } from 'react'
import { ResponsiveDialog } from '@/components/shared/responsive-dialog'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { usePermissions } from '@/features/auth/use-permissions'
import { cn } from '@/lib/utils'
import { labelsQuery, useSetLabels } from '../tools-api'
import { LabelDot } from './label-dot'

/*
 * Poner y quitar etiquetas a un chat (quien responde chats). Las etiquetas las crea el admin
 * en Configuración › Bandeja (enlace al pie si puede). La misma lista va en el perfil (ventana
 * flotante) y en el menú de la fila de la bandeja (diálogo).
 */

/** Lista de etiquetas con su casilla (marca y desmarca al instante). */
function LabelChecklist({ item }: { item: InboxItem }) {
  const labels = useQuery(labelsQuery())
  const set = useSetLabels()
  const { can } = usePermissions()
  const current = new Set(item.labels.map((l) => l.id))
  const toggle = (id: string) => {
    const next = new Set(current)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    set.mutate({ id: item.conversationId, labelIds: [...next] })
  }
  return (
    <>
      {labels.data?.length ? (
        <ul aria-label="Etiquetas" className="grid gap-0.5">
          {labels.data.map((l) => {
            const on = current.has(l.id)
            return (
              <li key={l.id}>
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={on}
                  disabled={set.isPending}
                  onClick={() => toggle(l.id)}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none',
                    'hover:bg-accent focus-visible:bg-accent disabled:opacity-60',
                  )}
                >
                  <LabelDot color={l.color} />
                  <span className="flex-1 truncate">{l.name}</span>
                  {on && <Check className="size-4 text-primary" aria-hidden="true" />}
                </button>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="px-2 py-2 text-muted-foreground text-sm">
          {labels.isPending ? 'Cargando…' : 'Aún no hay etiquetas.'}
        </p>
      )}
      {can('settings:manage') && (
        <Link
          to="/settings"
          search={{ tab: 'inbox' }}
          className="mt-1 border-t px-2 pt-2 text-primary text-xs hover:underline"
        >
          Crear o editar etiquetas
        </Link>
      )}
    </>
  )
}

export function LabelPicker({ item, trigger }: { item: InboxItem; trigger?: ReactNode }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        {trigger ?? (
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded-md text-primary text-sm hover:underline"
          >
            <Tags className="size-4" aria-hidden="true" /> Etiquetas
          </button>
        )}
      </PopoverTrigger>
      <PopoverContent align="start" className="grid w-64 gap-1 p-2">
        <p className="px-2 pt-1 pb-1.5 font-medium text-sm">Etiquetas del chat</p>
        <LabelChecklist item={item} />
      </PopoverContent>
    </Popover>
  )
}

/** «Etiquetas» desde el menú de la fila (el menú se cierra; la lista va en un diálogo). */
export function LabelsDialog({
  item,
  open,
  onOpenChange,
}: {
  item: InboxItem
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Etiquetas del chat"
      description="Marca o desmarca: se guarda al instante."
    >
      <div className="grid gap-1">
        <LabelChecklist item={item} />
      </div>
    </ResponsiveDialog>
  )
}
