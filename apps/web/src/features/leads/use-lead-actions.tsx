import type { LeadListItem, LeadStatus } from '@inmobiliaria/contracts'
import { Link } from '@tanstack/react-router'
import { ExternalLink, Pencil, Trash2 } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { EmployeeIaIcon, EmployeeIaPausedIcon } from '@/components/shared/employee-ia-icon'
import { type ActionMenuEntry, tidyEntries } from '@/components/ui/action-menu'
import { usePermissions } from '@/features/auth/use-permissions'
import { useAssignableTeam } from '@/features/properties/team'
import { leadDisplayName, STATUS_LABEL } from './labels'
import { useBotToggle, useChangeLeadStatus, useDeleteLead, useUpdateLead } from './mutations'
import { LEAD_STATUS_ORDER } from './search'

/*
 * Acciones de un lead en el listado: FUENTE ÚNICA del «⋯» de cada tarjeta/fila y de su
 * clic derecho / pulsación larga / tecla de menú (mismas entradas, mismo orden; patrón de
 * `usePropertyActions`). Paridad con la API (`route-policies.ts`): editar, cambiar estado, asignar
 * asesor y pausar el Empleado IA = `leads:write`; eliminar = `leads:delete` (solo administrador).
 * «Abrir» no pide permiso (el listado ya es `leads:read`).
 */

const NO_ADVISOR = '__none__'

export function useLeadActions(lead: LeadListItem): {
  entries: ActionMenuEntry[]
  dialog: ReactNode
} {
  const { can } = usePermissions()
  const write = can('leads:write')
  const { members } = useAssignableTeam()
  const changeStatus = useChangeLeadStatus()
  const update = useUpdateLead(lead.id)
  const bot = useBotToggle(lead.id)
  const remove = useDeleteLead()
  const [confirmDelete, setConfirmDelete] = useState(false)

  const setAdvisor = (value: string) => {
    const assignedTo = value === NO_ADVISOR ? null : value
    update.mutate({ patch: { assignedTo } })
  }

  const entries = tidyEntries([
    {
      type: 'item',
      id: 'open-tab',
      icon: <ExternalLink />,
      label: 'Abrir en otra pestaña',
      render: (content) => (
        <Link to="/leads/$id" params={{ id: lead.id }} target="_blank">
          {content}
        </Link>
      ),
    },
    write && {
      type: 'item',
      id: 'edit',
      icon: <Pencil />,
      label: 'Editar',
      render: (content) => (
        <Link to="/leads/$id/edit" params={{ id: lead.id }}>
          {content}
        </Link>
      ),
    },
    write && {
      type: 'item',
      id: 'bot',
      icon: lead.botPaused ? <EmployeeIaIcon /> : <EmployeeIaPausedIcon />,
      label: lead.botPaused ? 'Reanudar al Empleado IA' : 'Pausar al Empleado IA',
      disabled: bot.isPending,
      onSelect: () => bot.mutate({ paused: !lead.botPaused }),
    },
    { type: 'separator', id: 'sep-status' },
    // Un contacto que aún no responde no está en el embudo (sin estado).
    write && !lead.isContact && { type: 'label', id: 'status-label', label: 'Cambiar estado' },
    write &&
      !lead.isContact && {
        type: 'radio',
        id: 'status',
        value: lead.status,
        onValueChange: (v) => changeStatus.mutate({ id: lead.id, status: v as LeadStatus }),
        options: LEAD_STATUS_ORDER.map((s) => ({ value: s, label: STATUS_LABEL[s] })),
      },
    { type: 'separator', id: 'sep-advisor' },
    write && members.length > 0 && { type: 'label', id: 'advisor-label', label: 'Asesor' },
    write &&
      members.length > 0 && {
        type: 'radio',
        id: 'advisor',
        value: lead.assignedTo ?? NO_ADVISOR,
        onValueChange: setAdvisor,
        options: [
          { value: NO_ADVISOR, label: 'Sin asignar' },
          ...members.map((u) => ({ value: u.id, label: u.fullName })),
        ],
      },
    { type: 'separator', id: 'sep-delete' },
    can('leads:delete') && {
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
      title="Eliminar lead"
      description={`Se eliminará ${leadDisplayName(lead)} con su historial. Esta acción no se puede deshacer.`}
      confirmLabel="Eliminar"
      loading={remove.isPending}
      onConfirm={() =>
        remove.mutate(lead.id, {
          onSettled: () => setConfirmDelete(false),
        })
      }
    />
  )

  return { entries, dialog }
}
