import type { WebhookEndpoint } from '@inmobiliaria/contracts'
import { History, Pause, Pencil, Play, RefreshCw, Send, Trash2 } from 'lucide-react'
import { type ActionMenuEntry, tidyEntries } from '@/components/ui/action-menu'
import type { Pending } from './queries'

/**
 * Entradas del menú de un webhook (el «⋯», el clic derecho y la pulsación larga abren
 * ESTAS mismas). «Ver entregas» lo ve quien ve la sección; el resto pide `canManage`.
 */
export function endpointEntries(
  e: WebhookEndpoint,
  canManage: boolean,
  on: {
    history: (e: WebhookEndpoint) => void
    edit: (e: WebhookEndpoint) => void
    pending: (p: Pending) => void
    test: (id: string) => void
    reactivate: (id: string) => void
    testing: boolean
  },
): ActionMenuEntry[] {
  return tidyEntries([
    {
      type: 'item',
      id: 'history',
      icon: <History />,
      label: 'Ver entregas',
      onSelect: () => on.history(e),
    },
    canManage && {
      type: 'item',
      id: 'test',
      icon: <Send />,
      label: 'Enviar prueba',
      disabled: on.testing,
      onSelect: () => on.test(e.id),
    },
    canManage && {
      type: 'item',
      id: 'edit',
      icon: <Pencil />,
      label: 'Editar',
      onSelect: () => on.edit(e),
    },
    canManage && {
      type: 'item',
      id: 'rotate',
      icon: <RefreshCw />,
      label: 'Rotar secreto',
      onSelect: () => on.pending({ kind: 'rotate', endpoint: e }),
    },
    canManage &&
      (e.status === 'active'
        ? {
            type: 'item',
            id: 'disable',
            icon: <Pause />,
            label: 'Desactivar',
            onSelect: () => on.pending({ kind: 'disable', endpoint: e }),
          }
        : {
            type: 'item',
            id: 'enable',
            icon: <Play />,
            label: 'Reactivar',
            onSelect: () => on.reactivate(e.id),
          }),
    canManage && { type: 'separator', id: 'sep-delete' },
    canManage && {
      type: 'item',
      id: 'delete',
      icon: <Trash2 />,
      label: 'Eliminar',
      destructive: true,
      onSelect: () => on.pending({ kind: 'delete', endpoint: e }),
    },
  ])
}
