import {
  canChangePropertyStatus,
  PROPERTY_STATUSES,
  type PropertyListItem,
  type PropertyStatus,
  PUBLIC_PROPERTY_STATUSES,
} from '@inmobiliaria/contracts'
import { Link, useNavigate } from '@tanstack/react-router'
import {
  Copy,
  Globe,
  Link2,
  Pencil,
  SquareArrowOutUpRight,
  Star,
  StarOff,
  Trash2,
} from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { type ActionMenuEntry, tidyEntries } from '@/components/ui/action-menu'
import { useSession } from '@/features/auth/session'
import { usePermissions } from '@/features/auth/use-permissions'
import { PROPERTY_STATUS_LABELS } from '@/lib/labels'
import { useDeleteProperty, useDuplicateProperty, useUpdateProperty } from './mutations'

/*
 * Acciones de una propiedad: FUENTE ÚNICA del menú «Más» de la ficha, del «⋯» de cada
 * tarjeta/fila del listado y de su clic derecho. Las tres superficies pintan exactamente estas
 * entradas (`ActionDropdownMenu` / `ActionContextMenu`), con la misma visibilidad por permiso y
 * por estado. Paridad con la API: escribir = `properties:write`, eliminar = `properties:delete`
 * (solo administrador); el portal es público, así que sus dos entradas las ve cualquier rol.
 */

export type PropertyActionTarget = Pick<
  PropertyListItem,
  'id' | 'title' | 'status' | 'isFeatured' | 'moderation'
>

// sonner se importa bajo demanda (como en `query-client.ts`): no entra en el arranque.
const notify = (kind: 'success' | 'error', message: string) =>
  void import('@/lib/toast').then(({ toast }) => toast[kind](message))

/** ¿Se ve en el portal? Activa o Reservada y sin ocultar/bloquear por la plataforma. */
export function isOnPortal(p: PropertyActionTarget): boolean {
  const statusOk = (PUBLIC_PROPERTY_STATUSES as readonly PropertyStatus[]).includes(p.status)
  return statusOk && !['hidden', 'blocked'].includes(p.moderation?.status ?? 'approved')
}

export function portalUrl(slug: string, id: string): string {
  return `${window.location.origin}/p/${encodeURIComponent(slug)}/propiedades/${encodeURIComponent(id)}`
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    notify('success', 'Enlace copiado')
  } catch {
    notify('error', 'No se pudo copiar el enlace')
  }
}

export function usePropertyActions(
  property: PropertyActionTarget,
  {
    surface,
    afterDelete,
  }: {
    /** `list`: tarjeta o fila del listado (suma «Abrir en otra pestaña»). */
    surface: 'detail' | 'list'
    afterDelete?: () => void
  },
): { entries: ActionMenuEntry[]; dialog: ReactNode } {
  const { can } = usePermissions()
  const slug = useSession()?.tenant.slug
  const navigate = useNavigate()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const update = useUpdateProperty(property.id, { optimistic: true })
  const duplicate = useDuplicateProperty()
  const remove = useDeleteProperty()
  const write = can('properties:write')
  const publicUrl = slug && isOnPortal(property) ? portalUrl(slug, property.id) : null

  const setFeatured = (isFeatured: boolean) =>
    update.mutate(
      { isFeatured },
      {
        onSuccess: () =>
          notify('success', isFeatured ? 'Propiedad destacada' : 'Ya no está destacada'),
      },
    )
  const setStatus = (status: PropertyStatus) =>
    update.mutate(
      { status },
      { onSuccess: () => notify('success', `Estado: ${PROPERTY_STATUS_LABELS[status]}`) },
    )

  const entries = tidyEntries([
    surface === 'list' && {
      type: 'item',
      id: 'open-tab',
      icon: <SquareArrowOutUpRight />,
      label: 'Abrir en otra pestaña',
      render: (content) => (
        <Link to="/properties/$id" params={{ id: property.id }} target="_blank">
          {content}
        </Link>
      ),
    },
    { type: 'separator', id: 'sep-open' },
    write && {
      type: 'item',
      id: 'edit',
      icon: <Pencil />,
      label: 'Editar',
      render: (content) => (
        <Link to="/properties/$id/edit" params={{ id: property.id }}>
          {content}
        </Link>
      ),
    },
    write && {
      type: 'item',
      id: 'duplicate',
      icon: <Copy />,
      label: 'Duplicar',
      disabled: duplicate.isPending,
      onSelect: () =>
        duplicate.mutate(property.id, {
          onSuccess: (copy) =>
            void navigate({ to: '/properties/$id/edit', params: { id: copy.id } }),
        }),
    },
    write && {
      type: 'item',
      id: 'featured',
      icon: property.isFeatured ? <StarOff /> : <Star />,
      label: property.isFeatured ? 'Quitar de destacadas' : 'Destacar',
      onSelect: () => setFeatured(!property.isFeatured),
    },
    { type: 'separator', id: 'sep-portal' },
    !!publicUrl && {
      type: 'item',
      id: 'portal',
      icon: <Globe />,
      label: 'Ver en el portal',
      render: (content) => (
        <a href={publicUrl} target="_blank" rel="noopener noreferrer">
          {content}
        </a>
      ),
    },
    !!publicUrl && {
      type: 'item',
      id: 'copy-link',
      icon: <Link2 />,
      label: 'Copiar enlace del portal',
      onSelect: () => void copyText(publicUrl),
    },
    { type: 'separator', id: 'sep-status' },
    write && { type: 'label', id: 'status-label', label: 'Estado' },
    write && {
      type: 'radio',
      id: 'status',
      value: property.status,
      onValueChange: (v) => setStatus(v as PropertyStatus),
      options: PROPERTY_STATUSES.map((s) => {
        // A «Reservada» solo se llega desde «Activa».
        const blocked = !canChangePropertyStatus(property.status, s)
        return {
          value: s,
          label: PROPERTY_STATUS_LABELS[s],
          disabled: blocked,
          hint: blocked ? 'solo desde Activa' : undefined,
        }
      }),
    },
    { type: 'separator', id: 'sep-delete' },
    can('properties:delete') && {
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
      title="¿Eliminar esta propiedad?"
      description={`“${property.title}” y sus fotos se borrarán de forma permanente. Las citas y vistas asociadas quedarán sin propiedad.`}
      confirmLabel="Eliminar"
      loading={remove.isPending}
      onConfirm={() =>
        remove.mutate(property.id, {
          onSuccess: () => {
            setConfirmDelete(false)
            afterDelete?.()
          },
        })
      }
    />
  )

  return { entries, dialog }
}
