import type { AppointmentItem } from '@inmobiliaria/contracts'
import { Link } from '@tanstack/react-router'
import { CalendarCheck, Check, Pencil, UserX, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAppointmentActions } from '../use-appointment-actions'

/**
 * Botones de estado de una cita en su detalle. El listado usa el «⋯» y el clic derecho de cada
 * fila con las mismas acciones (`useAppointmentActions`).
 */
export function AppointmentActions({ appointment }: { appointment: AppointmentItem }) {
  const { actions, has, startConfirm, setDialog, mutation, dialogs } =
    useAppointmentActions(appointment)
  if (actions.length === 0) return null

  return (
    <div className="flex flex-wrap items-center gap-2">
      {has('approval') && (
        <>
          <Button onClick={() => setDialog('approve')} variant="gold">
            <Check />
            Registrar aprobación
          </Button>
          <Button onClick={() => setDialog('reject')} variant="outline">
            <X />
            Registrar rechazo
          </Button>
        </>
      )}
      {has('confirm') && (
        <Button
          onClick={startConfirm}
          loading={mutation.isPending && mutation.variables?.action === 'confirm'}
          variant={has('approval') ? 'outline' : 'default'}
        >
          <CalendarCheck />
          Confirmar
        </Button>
      )}
      {has('complete') && (
        <Button variant="outline" onClick={() => setDialog('complete')}>
          <Check />
          Marcar realizada
        </Button>
      )}
      {has('no_show') && (
        <Button variant="outline" onClick={() => setDialog('no_show')}>
          <UserX />
          No asistió
        </Button>
      )}
      {has('edit') && (
        <Button variant="outline" asChild>
          <Link to="/appointments/$id/edit" params={{ id: appointment.id }}>
            <Pencil />
            Editar
          </Link>
        </Button>
      )}
      {has('cancel') && (
        <Button
          variant="ghost"
          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
          onClick={() => setDialog('cancel')}
        >
          <X />
          Cancelar
        </Button>
      )}
      {dialogs}
    </div>
  )
}
