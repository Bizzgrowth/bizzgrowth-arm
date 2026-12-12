import type { EscalationListItem } from '@inmobiliaria/contracts'
import { Link } from '@tanstack/react-router'
import { Building2, CheckCircle2, ExternalLink, Hand, MessageCircle } from 'lucide-react'
import { type ActionMenuEntry, tidyEntries } from '@/components/ui/action-menu'
import { useSession } from '@/features/auth/session'
import { usePermissions } from '@/features/auth/use-permissions'
import { useEscalationActions } from './api'

/*
 * Acciones de una escalación en el listado: FUENTE ÚNICA del «⋯» de la fila y de su clic
 * derecho / pulsación larga / tecla de menú. Paridad con la API: tomar = `escalations:manage` y
 * solo si está abierta. «Marcar como resuelta» (nota opcional) abre su diálogo; cerrar/reabrir viven en el detalle.
 */
export function useEscalationRowActions(
  item: EscalationListItem,
  { onResolve }: { onResolve?: () => void } = {},
): ActionMenuEntry[] {
  const { can, isAdmin } = usePermissions()
  const session = useSession()
  const actions = useEscalationActions(item.id)
  const take = can('escalations:manage') && item.status === 'open'
  // Igual que la API: sin asignar, el asignado o un administrador.
  const resolve =
    !!onResolve &&
    can('escalations:manage') &&
    (item.status === 'open' || item.status === 'in_progress') &&
    (!item.assignedTo || item.assignedTo === session?.user.id || isAdmin)
  const leadId = item.lead?.id
  const propertyId = item.property?.id

  return tidyEntries([
    {
      type: 'item',
      id: 'open-tab',
      icon: <ExternalLink />,
      label: 'Abrir en otra pestaña',
      render: (content) => (
        <Link to="/escalations/$id" params={{ id: item.id }} target="_blank">
          {content}
        </Link>
      ),
    },
    !!leadId && {
      type: 'item',
      id: 'lead',
      icon: <MessageCircle />,
      label: 'Ver el lead y su conversación',
      render: (content) => (
        <Link to="/leads/$id" params={{ id: leadId }}>
          {content}
        </Link>
      ),
    },
    !!propertyId && {
      type: 'item',
      id: 'property',
      icon: <Building2 />,
      label: 'Ver la propiedad',
      render: (content) => (
        <Link to="/properties/$id" params={{ id: propertyId }}>
          {content}
        </Link>
      ),
    },
    (take || resolve) && { type: 'separator', id: 'sep-take' },
    take && {
      type: 'item',
      id: 'take',
      icon: <Hand />,
      label: 'Tomar escalación',
      disabled: actions.assign.isPending,
      onSelect: () => actions.assign.mutate({ optimisticUserId: session?.user.id ?? '' }),
    },
    resolve && {
      type: 'item',
      id: 'resolve',
      icon: <CheckCircle2 />,
      label: 'Marcar como resuelta',
      onSelect: onResolve,
    },
  ])
}
