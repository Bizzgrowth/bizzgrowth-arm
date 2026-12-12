import type { ApiKey } from '@inmobiliaria/contracts'
import { Ban, Pencil, RefreshCw, Trash2 } from 'lucide-react'
import { type ActionMenuEntry, tidyEntries } from '@/components/ui/action-menu'

export type KeyPending = { kind: 'revoke' | 'delete' | 'rotate'; key: ApiKey }

/**
 * Entradas del menú de una API key (el «⋯», el clic derecho y la pulsación larga abren
 * ESTAS mismas). Solo con `canManage` (`settings:manage`); editar, rotar y revocar solo si está activa.
 */
export function apiKeyEntries(
  k: ApiKey,
  canManage: boolean,
  on: { edit: (k: ApiKey) => void; pending: (p: KeyPending) => void },
): ActionMenuEntry[] {
  if (!canManage) return []
  return tidyEntries([
    k.isActive && {
      type: 'item',
      id: 'edit',
      icon: <Pencil />,
      label: 'Editar',
      onSelect: () => on.edit(k),
    },
    k.isActive && {
      type: 'item',
      id: 'rotate',
      icon: <RefreshCw />,
      label: 'Rotar clave',
      onSelect: () => on.pending({ kind: 'rotate', key: k }),
    },
    k.isActive && {
      type: 'item',
      id: 'revoke',
      icon: <Ban />,
      label: 'Revocar',
      onSelect: () => on.pending({ kind: 'revoke', key: k }),
    },
    { type: 'separator', id: 'sep-delete' },
    {
      type: 'item',
      id: 'delete',
      icon: <Trash2 />,
      label: 'Eliminar',
      destructive: true,
      onSelect: () => on.pending({ kind: 'delete', key: k }),
    },
  ])
}
