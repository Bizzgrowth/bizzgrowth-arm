import { isRedacted, type OwnerDetail, type OwnerListItem } from '@inmobiliaria/contracts'
import { useQueryClient } from '@tanstack/react-query'
import { MessageCircle, Pencil, PhoneCall, Trash2, UserRound } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { type ActionMenuEntry, tidyEntries } from '@/components/ui/action-menu'
import { usePermissions } from '@/features/auth/use-permissions'
import { useDeleteOwner } from './mutations'
import { ownerDetailQuery } from './queries'

/*
 * Acciones de un propietario en el listado: FUENTE ÚNICA del «⋯» de cada tarjeta/fila y de
 * su clic derecho / pulsación larga / tecla de menú (mismas entradas y orden). Paridad con la API
 * (`route-policies.ts`): editar y eliminar = `owners:write`; «Ver ficha» no pide permiso. Llamar y
 * escribir por WhatsApp se ofrecen solo si el teléfono viene completo (el rol solo lectura lo ve
 * enmascarado y no puede contactar desde aquí).
 */

const waLink = (phone: string) => `https://wa.me/${phone.replace(/\D/g, '')}`

export type OwnerActionTarget = Pick<OwnerListItem, 'id' | 'name' | 'phone' | 'propertyCount'>

export function useOwnerActions(
  owner: OwnerActionTarget,
  { onOpen, onEdit }: { onOpen: (id: string) => void; onEdit: (owner: OwnerDetail) => void },
): { entries: ActionMenuEntry[]; dialog: ReactNode } {
  const { can } = usePermissions()
  const write = can('owners:write')
  const qc = useQueryClient()
  const remove = useDeleteOwner()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const contact = !!owner.phone && !isRedacted(owner.phone)

  const edit = () =>
    void qc.fetchQuery(ownerDetailQuery(owner.id)).then(onEdit, () => {
      // Sin la ficha no hay qué editar: se abre la ficha, que muestra el error con «Reintentar».
      onOpen(owner.id)
    })

  const entries = tidyEntries([
    {
      type: 'item',
      id: 'open',
      icon: <UserRound />,
      label: 'Ver ficha',
      onSelect: () => onOpen(owner.id),
    },
    contact && { type: 'separator', id: 'sep-contact' },
    contact && {
      type: 'item',
      id: 'call',
      icon: <PhoneCall />,
      label: 'Llamar',
      render: (content) => <a href={`tel:${owner.phone}`}>{content}</a>,
    },
    contact && {
      type: 'item',
      id: 'whatsapp',
      icon: <MessageCircle />,
      label: 'Escribir por WhatsApp',
      render: (content) => (
        <a href={waLink(owner.phone)} target="_blank" rel="noopener noreferrer">
          {content}
        </a>
      ),
    },
    { type: 'separator', id: 'sep-edit' },
    write && { type: 'item', id: 'edit', icon: <Pencil />, label: 'Editar', onSelect: edit },
    { type: 'separator', id: 'sep-delete' },
    write && {
      type: 'item',
      id: 'delete',
      icon: <Trash2 />,
      label: 'Eliminar',
      destructive: true,
      onSelect: () => setConfirmDelete(true),
    },
  ])

  const dialog = (
    <ConfirmDialog
      open={confirmDelete}
      onOpenChange={setConfirmDelete}
      destructive
      title="¿Eliminar este propietario?"
      description={
        owner.propertyCount > 0
          ? `Sus ${owner.propertyCount} propiedad(es) quedarán sin propietario asignado. Esta acción no se puede deshacer.`
          : 'Esta acción no se puede deshacer.'
      }
      confirmLabel="Eliminar"
      loading={remove.isPending}
      onConfirm={() => remove.mutate(owner.id, { onSettled: () => setConfirmDelete(false) })}
    />
  )

  return { entries, dialog }
}
