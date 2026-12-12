import type { AppointmentItem, PropertyDetail } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { CalendarClock, MessageCircle, TriangleAlert, X } from 'lucide-react'
import { m } from 'motion/react'
import { type ReactNode, useEffect, useId, useState } from 'react'
import { formatPhone } from '@/components/shared/phone-input'
import { ResponsiveDialog } from '@/components/shared/responsive-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { usePermissions } from '@/features/auth/use-permissions'
import { formatDateTime, formatRelative } from '@/features/properties/format'
import { PROPERTY_STATUS_LABELS } from '@/lib/labels'
import { cn } from '@/lib/utils'
import { slideUp } from '@/motion/presets'
import { useAppointmentAction } from '../mutations'
import { propertyUnavailableAppointmentsQuery } from '../queries'
import { AppointmentStatusBadge } from './appointment-status-badge'

/*
 * "La propiedad ya no está disponible". Si una propiedad sale de `active`, sus citas
 * futuras NO se cancelan solas: el asesor decide con el cliente. Aquí viven el aviso de la cita
 * (detalle), el de la ficha de la propiedad (lista de citas afectadas), el distintivo del listado
 * y el diálogo de cancelación con mensaje al cliente. La API marca cada cita con
 * `propertyUnavailable`; si la propiedad vuelve a `active`, el aviso desaparece solo.
 */

export const UNAVAILABLE_TITLE = 'La propiedad ya no está disponible'
const DEFAULT_REASON = 'La propiedad ya no está disponible'

const statusText = (status: string) =>
  (PROPERTY_STATUS_LABELS[status as keyof typeof PROPERTY_STATUS_LABELS] ?? status).toLowerCase()

/** Distintivo compacto para filas de listados y calendario. */
export function PropertyUnavailableBadge({ className }: { className?: string }) {
  return (
    <Badge variant="warning" className={className}>
      <TriangleAlert aria-hidden="true" />
      Propiedad no disponible
    </Badge>
  )
}

/**
 * Cancelar una cita afectada avisando al cliente: el motivo llega prellenado y el cliente recibe
 * el WhatsApp con el motivo (también se avisa al asesor y, si ya sabía de la visita, al dueño).
 */
export function CancelUnavailableDialog({
  appointment,
  open,
  onOpenChange,
}: {
  appointment: AppointmentItem
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const mutation = useAppointmentAction(appointment.id)
  const [reason, setReason] = useState(DEFAULT_REASON)
  const id = useId()
  useEffect(() => {
    if (open) setReason(DEFAULT_REASON)
  }, [open])
  const client = appointment.lead.name ?? formatPhone(appointment.lead.phone)
  const empty = reason.trim().length === 0

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={(o) => {
        if (!mutation.isPending) onOpenChange(o)
      }}
      title="Cancelar la visita y avisar al cliente"
      description={`${client} recibirá un WhatsApp con el motivo. La visita del ${formatDateTime(appointment.scheduledAt)} quedará cancelada.`}
      footer={
        <>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={mutation.isPending}
          >
            Volver
          </Button>
          <Button
            variant="destructive"
            loading={mutation.isPending}
            disabled={empty}
            onClick={() =>
              mutation.mutate(
                { action: 'cancel', reason: reason.trim(), notify: true },
                { onSettled: () => onOpenChange(false) },
              )
            }
          >
            Cancelar y avisar
          </Button>
        </>
      }
    >
      <div className="grid gap-2">
        <Label htmlFor={id}>Mensaje para el cliente</Label>
        <Textarea
          id={id}
          value={reason}
          maxLength={500}
          rows={3}
          onChange={(e) => setReason(e.target.value)}
        />
        <p className="flex items-start gap-1.5 text-muted-foreground text-xs">
          <MessageCircle className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          Se envía como motivo de la cancelación. Puedes ofrecerle otra propiedad desde su ficha.
        </p>
      </div>
    </ResponsiveDialog>
  )
}

function QuickActions({
  appointment,
  size = 'default',
  className,
}: {
  appointment: AppointmentItem
  size?: 'default' | 'sm'
  className?: string
}) {
  const [open, setOpen] = useState(false)
  return (
    // Móvil: botones apilados a todo el ancho (no caben lado a lado); desde `sm`, en línea.
    <div className={cn('grid gap-2 sm:flex sm:flex-wrap sm:items-center', className)}>
      <Button variant="outline" size={size} className="w-full sm:w-auto" asChild>
        <Link to="/appointments/$id/edit" params={{ id: appointment.id }}>
          <CalendarClock />
          Reprogramar
        </Link>
      </Button>
      <Button
        variant="outline"
        size={size}
        className="w-full text-destructive hover:bg-destructive/10 hover:text-destructive sm:w-auto"
        onClick={() => setOpen(true)}
      >
        <X />
        Cancelar y avisar
      </Button>
      <CancelUnavailableDialog appointment={appointment} open={open} onOpenChange={setOpen} />
    </div>
  )
}

function NoticeShell({
  title,
  children,
  testId,
}: {
  title: string
  children: ReactNode
  testId: string
}) {
  return (
    <m.section
      variants={slideUp}
      initial="hidden"
      animate="visible"
      role="status"
      aria-label={title}
      data-testid={testId}
      className="flex gap-3 rounded-2xl border border-warning/45 bg-warning/10 p-4 text-sm"
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-warning/25 text-warning-foreground dark:text-warning">
        <TriangleAlert className="size-4.5" aria-hidden="true" />
      </span>
      <div className="grid min-w-0 flex-1 gap-3">{children}</div>
    </m.section>
  )
}

/** Aviso en el detalle de una cita cuya propiedad ya no está activa. */
export function PropertyUnavailableNotice({ appointment: a }: { appointment: AppointmentItem }) {
  const { can } = usePermissions()
  if (!a.propertyUnavailable || !a.property) return null
  return (
    <NoticeShell title={UNAVAILABLE_TITLE} testId="appointment-property-unavailable">
      <div className="grid gap-1">
        <p className="font-semibold">{UNAVAILABLE_TITLE}</p>
        <p className="text-pretty text-muted-foreground">
          «{a.property.title}» está {statusText(a.property.status)}. La visita no se canceló sola:
          habla con el cliente y decide si la cancelas (le llega un mensaje) o la reprogramas.
        </p>
      </div>
      {can('appointments:write') && <QuickActions appointment={a} />}
    </NoticeShell>
  )
}

/**
 * Aviso en la ficha de la propiedad: lista las visitas futuras afectadas con acciones rápidas.
 * Solo consulta si la propiedad no está activa; sin citas afectadas no muestra nada.
 */
export function PropertyAffectedAppointments({
  property,
}: {
  property: Pick<PropertyDetail, 'id' | 'status' | 'title'>
}) {
  const { can } = usePermissions()
  const inactive = property.status !== 'active'
  const query = useQuery(propertyUnavailableAppointmentsQuery(property.id, inactive))
  const items = query.data ?? []
  if (!inactive || items.length === 0) return null
  const write = can('appointments:write')
  const n = items.length

  return (
    <NoticeShell title={UNAVAILABLE_TITLE} testId="property-unavailable-appointments">
      <div className="grid gap-1">
        <p className="font-semibold">{UNAVAILABLE_TITLE}</p>
        <p className="text-pretty text-muted-foreground">
          Está {statusText(property.status)} y tiene{' '}
          {n === 1
            ? '1 visita futura que no se canceló sola'
            : `${n} visitas futuras que no se cancelaron solas`}
          . Decide con cada cliente si la cancelas (le llega un mensaje) o la reprogramas.
        </p>
      </div>
      <ul className="grid gap-2">
        {items.map((a) => (
          <li
            key={a.id}
            className="grid gap-2 rounded-xl border bg-card p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-4"
          >
            <div className="grid min-w-0 gap-1">
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <Link
                  to="/appointments/$id"
                  params={{ id: a.id }}
                  className="truncate font-medium hover:text-primary"
                >
                  {a.lead.name ?? formatPhone(a.lead.phone)}
                </Link>
                <AppointmentStatusBadge status={a.status} />
              </div>
              <p className="text-muted-foreground text-xs tabular-nums">
                {formatDateTime(a.scheduledAt)} · {formatRelative(a.scheduledAt)}
                {a.assignedUser ? ` · Asesor: ${a.assignedUser.fullName}` : ' · Sin asesor'}
              </p>
            </div>
            {write && <QuickActions appointment={a} size="sm" />}
          </li>
        ))}
      </ul>
    </NoticeShell>
  )
}
