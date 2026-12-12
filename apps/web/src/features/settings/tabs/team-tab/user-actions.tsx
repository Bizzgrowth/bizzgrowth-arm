import { type User, type UserRole, userRoleSchema } from '@inmobiliaria/contracts'
import { Ban, Pencil, RotateCcw, Send, Trash2 } from 'lucide-react'
import { type ActionMenuEntry, tidyEntries } from '@/components/ui/action-menu'
import { ROLE_LABELS } from '@/features/auth/permissions'

export type UserActionHandlers = {
  onEdit: () => void
  onRole: (role: UserRole) => void
  onDeactivate: () => void
  onActivate: () => void
  onDelete: () => void
  onResend: () => void
}

/**
 * Entradas del menú de un usuario del equipo: las MISMAS en el «⋯», el clic derecho y la
 * pulsación larga / tecla de menú. Quien las pinta ya comprobó `team:manage`; sobre uno mismo no
 * se cambia el rol, ni se desactiva ni se elimina.
 */
export function userActionEntries(
  user: User,
  isMe: boolean,
  h: UserActionHandlers,
): ActionMenuEntry[] {
  return tidyEntries([
    { type: 'label', id: 'who', label: <span className="truncate">{user.fullName}</span> },
    { type: 'item', id: 'edit', icon: <Pencil />, label: 'Editar datos', onSelect: h.onEdit },
    { type: 'label', id: 'role-label', label: 'Cambiar rol' },
    {
      type: 'radio',
      id: 'role',
      value: user.role,
      onValueChange: (v) => h.onRole(userRoleSchema.parse(v)),
      options: userRoleSchema.options.map((r) => ({
        value: r,
        label: ROLE_LABELS[r],
        disabled: isMe,
      })),
    },
    user.status === 'invited' && {
      type: 'item',
      id: 'resend',
      icon: <Send />,
      label: 'Reenviar invitación',
      onSelect: h.onResend,
    },
    { type: 'separator', id: 'sep-state' },
    user.isActive
      ? {
          type: 'item',
          id: 'deactivate',
          icon: <Ban />,
          label: 'Desactivar',
          disabled: isMe,
          onSelect: h.onDeactivate,
        }
      : {
          type: 'item',
          id: 'activate',
          icon: <RotateCcw />,
          label: 'Reactivar',
          onSelect: h.onActivate,
        },
    {
      type: 'item',
      id: 'delete',
      icon: <Trash2 />,
      label: 'Eliminar',
      destructive: true,
      disabled: isMe,
      onSelect: h.onDelete,
    },
  ])
}
