import type {
  PartnerRequestSummary,
  PlatformRequestStatus,
  PlatformTenantSummary,
} from '@inmobiliaria/contracts'
import {
  Eye,
  EyeOff,
  FolderOpen,
  PauseCircle,
  PhoneCall,
  PlayCircle,
  RotateCcw,
  XCircle,
} from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { type ActionMenuEntry, tidyEntries } from '@/components/ui/action-menu'
import { toast } from '@/lib/toast'
import { useSetTenantStatus, useUpdateRequest, useUpdateTenant } from './api'
import { REQUEST_STATUS_LABELS } from './labels'

/*
 * Acciones de una inmobiliaria y de una solicitud en el listado de la consola: FUENTE ÚNICA
 * del «⋯», el clic derecho y la pulsación larga / tecla de menú. Toda la consola es de
 * administrador de plataforma (la API responde 404 al resto); las acciones son las mismas de la
 * ficha lateral, con su confirmación (suspender pide motivo).
 */

export function useTenantActions(
  t: PlatformTenantSummary,
  onOpen: () => void,
): { entries: ActionMenuEntry[]; dialog: ReactNode } {
  const update = useUpdateTenant(t.id)
  const status = useSetTenantStatus(t.id)
  const [suspendOpen, setSuspendOpen] = useState(false)
  const suspended = t.status === 'suspended'

  const entries = tidyEntries([
    { type: 'item', id: 'open', icon: <FolderOpen />, label: 'Abrir ficha', onSelect: onOpen },
    {
      type: 'item',
      id: 'portal',
      icon: t.visibleInPortal ? <EyeOff /> : <Eye />,
      label: t.visibleInPortal ? 'Ocultar del portal' : 'Publicar en el portal',
      disabled: update.isPending,
      onSelect: () =>
        update.mutate(
          { portalEnabled: !t.visibleInPortal },
          {
            onSuccess: () =>
              toast.success(t.visibleInPortal ? 'Oculta del portal' : 'Publicada en el portal'),
            onError: (e) => toast.error(e.message),
          },
        ),
    },
    { type: 'separator', id: 'sep-status' },
    suspended
      ? {
          type: 'item',
          id: 'reactivate',
          icon: <PlayCircle />,
          label: 'Reactivar inmobiliaria',
          disabled: status.isPending,
          onSelect: () =>
            status.mutate(
              { suspend: false },
              {
                onSuccess: () => toast.success(`${t.name} reactivada`),
                onError: (e) => toast.error(e.message),
              },
            ),
        }
      : {
          type: 'item',
          id: 'suspend',
          icon: <PauseCircle />,
          label: 'Suspender inmobiliaria',
          destructive: true,
          onSelect: () => setSuspendOpen(true),
        },
  ])

  const dialog = (
    <ConfirmDialog
      open={suspendOpen}
      onOpenChange={setSuspendOpen}
      title={`Suspender ${t.name}`}
      description="Su equipo podrá entrar, pero verá un aviso y sus inmuebles saldrán del portal y de su catálogo público. Puedes reactivarla cuando quieras."
      confirmLabel="Suspender"
      destructive
      loading={status.isPending}
      reason={{
        label: 'Motivo (interno, queda en la auditoría)',
        placeholder: 'Ej.: pago pendiente, contenido en revisión…',
        required: true,
        maxLength: 500,
      }}
      onConfirm={(reason) =>
        status.mutate(
          { suspend: true, reason },
          {
            onSuccess: () => {
              setSuspendOpen(false)
              toast.success(`${t.name} suspendida`)
            },
            onError: (e) => toast.error(e.message),
          },
        )
      }
    />
  )
  return { entries, dialog }
}

export function useRequestActions(r: PartnerRequestSummary, onOpen: () => void): ActionMenuEntry[] {
  const update = useUpdateRequest(r.id)
  const approved = r.status === 'approved'
  const setStatus = (status: Exclude<PlatformRequestStatus, 'approved'>) =>
    update.mutate(
      { status },
      {
        onSuccess: () =>
          toast.success(`Solicitud marcada como ${REQUEST_STATUS_LABELS[status].toLowerCase()}`),
        onError: (e) => toast.error(e.message),
      },
    )

  return tidyEntries([
    {
      type: 'item',
      id: 'open',
      icon: <FolderOpen />,
      label: approved ? 'Abrir solicitud' : 'Abrir y aprobar',
      onSelect: onOpen,
    },
    !approved && { type: 'separator', id: 'sep-status' },
    !approved &&
      (r.status === 'contacted'
        ? {
            type: 'item',
            id: 'new',
            icon: <RotateCcw />,
            label: 'Volver a nueva',
            disabled: update.isPending,
            onSelect: () => setStatus('new'),
          }
        : {
            type: 'item',
            id: 'contacted',
            icon: <PhoneCall />,
            label: 'Marcar como contactada',
            disabled: update.isPending,
            onSelect: () => setStatus('contacted'),
          }),
    !approved &&
      (r.status === 'rejected'
        ? {
            type: 'item',
            id: 'reopen',
            icon: <RotateCcw />,
            label: 'Reabrir',
            disabled: update.isPending,
            onSelect: () => setStatus('new'),
          }
        : {
            type: 'item',
            id: 'reject',
            icon: <XCircle />,
            label: 'Rechazar',
            destructive: true,
            disabled: update.isPending,
            onSelect: () => setStatus('rejected'),
          }),
  ])
}
