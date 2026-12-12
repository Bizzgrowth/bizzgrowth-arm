import type { InboxItem } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { EmployeeIaIcon } from '@/components/shared/employee-ia-icon'

import { usePermissions } from '@/features/auth/use-permissions'
import { copilotTeamMatchQuery } from './api'

/*
 * En el chat de CLIENTE de alguien que además es del equipo (su celular o LID es el de una
 * persona del copiloto conectada), un aviso discreto con enlace a sus pedidos en Bandeja › Copiloto.
 * Solo para administradores (los únicos que ven el copiloto); al resto no se le pide ni se le dice.
 */
export function TeamMemberNote({ item }: { item: InboxItem }) {
  const { can } = usePermissions()
  const admin = can('settings:manage')
  const match = useQuery({
    ...copilotTeamMatchQuery(item.lead.id),
    enabled: admin && item.lead.channel === 'whatsapp',
  })
  const m = admin ? match.data : null
  if (!m) return null
  return (
    <p
      data-team-member-note
      className="flex flex-wrap items-center gap-x-2 gap-y-0.5 border-b bg-gold/8 px-4 py-1.5 text-xs dark:bg-gold/10"
    >
      <EmployeeIaIcon
        className="size-3.5 shrink-0 text-gold-foreground dark:text-gold"
        aria-hidden="true"
      />
      <span className="text-foreground/80">
        Esta persona es del equipo ({m.memberName}): sus pedidos al copiloto están en Copiloto.
      </span>
      <Link
        to="/bandeja"
        search={{ v: 'copilot', ...(m.chat ? { cp: m.chat } : {}) }}
        className="font-medium text-gold-foreground underline-offset-2 hover:underline focus-visible:underline dark:text-gold"
      >
        Ver en Copiloto
      </Link>
    </p>
  )
}
