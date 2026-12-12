import type { AppointmentItem } from '@inmobiliaria/contracts'
import { Link } from '@tanstack/react-router'
import { CalendarCheck, Check, ExternalLink, Pencil, UserX, X } from 'lucide-react'
import { type ReactNode, useId, useState } from 'react'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { tidyEntries } from '@/components/ui/action-menu'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { usePermissions } from '@/features/auth/use-permissions'
import { type ActionInput, useAppointmentAction } from './mutations'
import { type AppointmentAction, actionsFor } from './status'

/*
 * Acciones de una cita: FUENTE ÚNICA de los botones del detalle, del «⋯» de cada fila del listado
 * y de su clic derecho / pulsación larga (mismas entradas y orden que los tres caminos).
 * Paridad con la API: todo cambio de estado y editar = `appointments:write`; «Abrir» no pide
 * permiso. Solo aparecen las transiciones válidas para el estado actual (`actionsFor`).
 */

export type DialogKind = 'confirm' | 'complete' | 'no_show' | 'cancel' | 'approve' | 'reject' | null

/** Acciones visibles para el usuario actual: ninguna sin `appointments:write`. */
export function useVisibleActions(appointment: Pick<AppointmentItem, 'status'>) {
  const { can } = usePermissions()
  if (!can('appointments:write')) return [] as AppointmentAction[]
  return actionsFor(appointment.status)
}

export function useAppointmentActions(appointment: AppointmentItem) {
  const actions = useVisibleActions(appointment)
  const mutation = useAppointmentAction(appointment.id)
  const [dialog, setDialog] = useState<DialogKind>(null)
  const [notify, setNotify] = useState(true)
  const notifyId = useId()
  const has = (a: AppointmentAction) => actions.includes(a)
  const run = (input: ActionInput) => mutation.mutate(input, { onSettled: () => setDialog(null) })

  // Sin celular del cliente, confirmar pide un segundo vistazo (advierte, no bloquea).
  const startConfirm = () =>
    appointment.lead.phone ? run({ action: 'confirm' }) : setDialog('confirm')

  const dialogs = (
    <>
      <ConfirmDialog
        open={dialog === 'confirm'}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Confirmar la visita"
        description={
          <>
            Este cliente no tiene celular guardado: WhatsApp ocultó su número, así que no podrás
            llamarlo si no llega. El Empleado IA se lo pide al agendar; puedes confirmar igual y
            escribirle desde el chat.
          </>
        }
        confirmLabel="Confirmar igual"
        loading={mutation.isPending}
        onConfirm={() => run({ action: 'confirm' })}
      />
      <ConfirmDialog
        open={dialog === 'complete'}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Marcar la visita como realizada"
        description="Las notas se agregan a las existentes de la cita."
        confirmLabel="Marcar realizada"
        loading={mutation.isPending}
        reason={{
          label: 'Notas de la visita',
          placeholder: '¿Cómo le fue al cliente?',
          maxLength: 5000,
        }}
        onConfirm={(notes) => run({ action: 'complete', notes })}
      />
      <ConfirmDialog
        open={dialog === 'no_show'}
        onOpenChange={(o) => !o && setDialog(null)}
        title="¿El cliente no asistió?"
        description="La cita quedará registrada como «No asistió». Esta acción no se puede deshacer."
        confirmLabel="Registrar inasistencia"
        destructive
        loading={mutation.isPending}
        onConfirm={() => run({ action: 'no_show' })}
      />
      <ConfirmDialog
        open={dialog === 'cancel'}
        onOpenChange={(o) => {
          if (!o) setDialog(null)
          else setNotify(true)
        }}
        title="Cancelar la cita"
        description="Se liberará el horario de la visita."
        confirmLabel="Cancelar cita"
        cancelLabel="Volver"
        destructive
        loading={mutation.isPending}
        reason={{
          label: 'Motivo',
          placeholder: 'Ej.: el cliente pidió reprogramar',
          maxLength: 500,
        }}
        onConfirm={(reason) => run({ action: 'cancel', reason, notify })}
      >
        <div className="flex items-center justify-between gap-3 rounded-xl border bg-muted/40 p-3">
          <Label htmlFor={notifyId} className="grid gap-1 font-normal">
            <span className="font-medium">Avisar por WhatsApp</span>
            <span className="text-muted-foreground text-xs">Al asesor y al propietario.</span>
          </Label>
          <Switch id={notifyId} checked={notify} onCheckedChange={setNotify} />
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog === 'approve' || dialog === 'reject'}
        onOpenChange={(o) => !o && setDialog(null)}
        title={
          dialog === 'reject'
            ? 'Registrar rechazo del propietario'
            : 'Registrar aprobación del propietario'
        }
        description={
          dialog === 'reject'
            ? 'La cita se cancelará porque el propietario no autorizó la visita.'
            : 'La cita pasará a «Agendada» con la autorización del propietario.'
        }
        confirmLabel={dialog === 'reject' ? 'Registrar rechazo' : 'Registrar aprobación'}
        destructive={dialog === 'reject'}
        loading={mutation.isPending}
        reason={{
          label: 'Notas',
          placeholder: 'Ej.: aprobó por llamada telefónica',
          maxLength: 1000,
        }}
        onConfirm={(notes) =>
          run({ action: 'approval', decision: dialog === 'reject' ? 'reject' : 'approve', notes })
        }
      />
    </>
  )

  const entries = tidyEntries([
    {
      type: 'item',
      id: 'open-tab',
      icon: <ExternalLink />,
      label: 'Abrir en otra pestaña',
      render: (content) => (
        <Link to="/appointments/$id" params={{ id: appointment.id }} target="_blank">
          {content}
        </Link>
      ),
    },
    { type: 'separator', id: 'sep-open' },
    has('approval') && {
      type: 'item',
      id: 'approve',
      icon: <Check />,
      label: 'Registrar aprobación',
      onSelect: () => setDialog('approve'),
    },
    has('approval') && {
      type: 'item',
      id: 'reject',
      icon: <X />,
      label: 'Registrar rechazo',
      onSelect: () => setDialog('reject'),
    },
    has('confirm') && {
      type: 'item',
      id: 'confirm',
      icon: <CalendarCheck />,
      label: 'Confirmar',
      onSelect: startConfirm,
    },
    has('complete') && {
      type: 'item',
      id: 'complete',
      icon: <Check />,
      label: 'Marcar realizada',
      onSelect: () => setDialog('complete'),
    },
    has('no_show') && {
      type: 'item',
      id: 'no-show',
      icon: <UserX />,
      label: 'No asistió',
      onSelect: () => setDialog('no_show'),
    },
    has('edit') && {
      type: 'item',
      id: 'edit',
      icon: <Pencil />,
      label: 'Editar o reprogramar',
      render: (content) => (
        <Link to="/appointments/$id/edit" params={{ id: appointment.id }}>
          {content}
        </Link>
      ),
    },
    { type: 'separator', id: 'sep-cancel' },
    has('cancel') && {
      type: 'item',
      id: 'cancel',
      icon: <X />,
      label: 'Cancelar cita',
      destructive: true,
      onSelect: () => setDialog('cancel'),
    },
  ])

  return {
    actions,
    has,
    run,
    startConfirm,
    setDialog,
    mutation,
    entries,
    dialogs: dialogs as ReactNode,
  }
}
