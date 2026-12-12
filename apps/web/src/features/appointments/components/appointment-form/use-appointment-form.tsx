import { zodResolver } from '@hookform/resolvers/zod'
import {
  type AppointmentItem,
  type AppointmentUpdateInput,
  appointmentConflictDetailsSchema,
  appointmentCreateSchema,
  appointmentUpdateSchema,
  leadListItemSchema,
} from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { House } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useController, useForm, useWatch } from 'react-hook-form'
import type { PickerOption } from '@/components/shared/entity-picker'
import { formatPhone } from '@/components/shared/phone-input'
import { usePermissions } from '@/features/auth/use-permissions'
import { formatCOPShort } from '@/features/properties/format'
import { propertyDetailQuery, usePropertyOptions } from '@/features/properties/queries'
import { useAssignableTeam } from '@/features/properties/team'
import { api, isApiError } from '@/lib/api-client'
import { queryKeys } from '@/lib/query-keys'
import { STALE_TIMES } from '@/lib/stale-times'
import { toast } from '@/lib/toast'
import { addDays, todayYmd, zonedParts, zonedToIso } from '../../datetime'
import { useCreateAppointment, useUpdateAppointment } from '../../mutations'
import { ownerAvailabilityQuery, useLeadOptions } from '../../queries'
import { type AvailabilityWindow, isWithinAvailability } from '../date-time-picker'
import { type AppointmentFormValues, appointmentFormSchema, type Conflict, nextDow } from './schema'

export interface AppointmentFormProps {
  /** Edición: cita existente. */
  appointment?: AppointmentItem
  /** Alta: valores iniciales desde la URL. */
  defaults?: { leadId?: string; propertyId?: string; date?: string }
}

/**
 * Estado del formulario de cita: valores iniciales (alta o edición), selectores de lead y
 * propiedad, disponibilidad del propietario, conflictos de horario y envío (alta o PATCH).
 */
export function useAppointmentForm({ appointment, defaults }: AppointmentFormProps) {
  const editing = !!appointment
  const navigate = useNavigate()
  const { isAdmin } = usePermissions()
  const { members } = useAssignableTeam()
  const create = useCreateAppointment()
  const update = useUpdateAppointment(appointment?.id ?? '')
  const [conflict, setConflict] = useState<Conflict | null>(null)
  const [leadSearch, setLeadSearch] = useState('')
  const [propertySearch, setPropertySearch] = useState('')

  const initial = useMemo<AppointmentFormValues>(() => {
    if (appointment) {
      const { date, time } = zonedParts(appointment.scheduledAt)
      return {
        leadId: appointment.leadId,
        propertyId: appointment.propertyId,
        date,
        time,
        durationMinutes: appointment.durationMinutes,
        assignedTo: appointment.assignedTo,
        notes: appointment.notes ?? '',
        status: 'scheduled',
        skipOwnerApproval: false,
      }
    }
    return {
      leadId: defaults?.leadId ?? '',
      propertyId: defaults?.propertyId ?? null,
      date: defaults?.date && defaults.date >= todayYmd() ? defaults.date : '',
      time: '',
      durationMinutes: 60,
      assignedTo: null,
      notes: '',
      status: 'scheduled',
      skipOwnerApproval: false,
    }
  }, [appointment, defaults])

  const form = useForm<AppointmentFormValues>({
    resolver: zodResolver(appointmentFormSchema),
    defaultValues: initial,
    mode: 'onTouched',
  })
  const { errors, isSubmitting } = form.formState
  const leadField = useController({ control: form.control, name: 'leadId' })
  const propertyField = useController({ control: form.control, name: 'propertyId' })
  const [leadId, propertyId, date, time, duration, skip] = useWatch({
    control: form.control,
    name: ['leadId', 'propertyId', 'date', 'time', 'durationMinutes', 'skipOwnerApproval'],
  })

  // Opciones de los selectores
  const leads = useLeadOptions(leadSearch, !editing)
  const properties = usePropertyOptions(propertySearch)
  const prefilledLead = useQuery({
    queryKey: [...queryKeys.leads.detail(defaults?.leadId ?? ''), 'ref'],
    queryFn: ({ signal }) =>
      api.get(`/v1/leads/${defaults?.leadId}`, { schema: leadListItemSchema, signal }),
    enabled: !editing && !!defaults?.leadId,
    staleTime: STALE_TIMES.leads,
  })
  const prefilledProperty = useQuery({
    ...propertyDetailQuery(defaults?.propertyId ?? ''),
    enabled: !editing && !!defaults?.propertyId,
  })

  const leadOptions: PickerOption[] = (leads.data ?? []).map((l) => ({
    value: l.id,
    label: l.name ?? formatPhone(l.phone),
    description: l.name ? formatPhone(l.phone) : 'Sin nombre',
  }))
  const propertyOptions: PickerOption[] = (properties.data ?? []).map((p) => ({
    value: p.id,
    label: p.title,
    description: [
      p.propertyCode,
      p.zone ?? p.city,
      formatCOPShort(p.isForRent && !p.isForSale ? p.rentPrice : p.price),
    ]
      .filter(Boolean)
      .join(' · '),
    leading: p.images[0] ? (
      <img
        src={p.images[0]}
        alt=""
        width={32}
        height={32}
        loading="lazy"
        decoding="async"
        className="size-8 shrink-0 rounded-md object-cover"
      />
    ) : (
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted">
        <House className="size-4 text-muted-foreground" />
      </span>
    ),
  }))

  const leadLabel = appointment
    ? (appointment.lead.name ?? formatPhone(appointment.lead.phone))
    : prefilledLead.data
      ? (prefilledLead.data.name ?? formatPhone(prefilledLead.data.phone))
      : undefined
  const propertyLabel =
    appointment?.property && appointment.property.id === propertyId
      ? appointment.property.title
      : prefilledProperty.data?.id === propertyId
        ? prefilledProperty.data?.title
        : undefined

  // Disponibilidad del propietario de la propiedad elegida
  const availability = useQuery({
    ...ownerAvailabilityQuery(propertyId ?? ''),
    enabled: !!propertyId,
    retry: false,
  })
  const requiresApproval = !!availability.data?.requiresApproval
  const windows: AvailabilityWindow[] = requiresApproval
    ? (availability.data?.slots ?? []).map((s) => ({
        dayOfWeek: s.dayOfWeek,
        start: s.start,
        end: s.end,
      }))
    : []
  const outside =
    requiresApproval &&
    windows.length > 0 &&
    !!date &&
    !!time &&
    !isWithinAvailability(windows, date, time, duration)

  const applySlot = (dow: number, start: string) => {
    const base = date && date >= todayYmd() ? date : todayYmd()
    let d = nextDow(base, dow)
    if (d === todayYmd() && zonedToIso(d, start) <= new Date().toISOString()) d = addDays(d, 7)
    form.setValue('date', d, { shouldValidate: true, shouldDirty: true })
    form.setValue('time', start, { shouldValidate: true, shouldDirty: true })
    setConflict(null)
  }

  const handleError = (e: unknown) => {
    if (isApiError(e) && e.code === 'CONFLICT') {
      const details = appointmentConflictDetailsSchema.safeParse(e.details)
      if (details.success) {
        setConflict({ slots: details.data.availableSlots })
        toast.error('El propietario no está disponible a esa hora')
        return
      }
    }
    toast.error(e instanceof Error ? e.message : 'No se pudo guardar la cita')
  }

  const onSubmit = form.handleSubmit(async (v) => {
    setConflict(null)
    const scheduledAt = zonedToIso(v.date, v.time)
    try {
      if (!appointment) {
        const input = appointmentCreateSchema.parse({
          leadId: v.leadId,
          propertyId: v.propertyId,
          scheduledAt,
          durationMinutes: v.durationMinutes,
          assignedTo: v.assignedTo,
          notes: v.notes,
          status: v.status,
          skipOwnerApproval: isAdmin && v.skipOwnerApproval,
        })
        const created = await create.mutateAsync(input)
        void navigate({ to: '/appointments/$id', params: { id: created.id } })
        return
      }
      const patch: AppointmentUpdateInput = {}
      if (scheduledAt !== new Date(appointment.scheduledAt).toISOString())
        patch.scheduledAt = scheduledAt
      if (v.propertyId !== appointment.propertyId) patch.propertyId = v.propertyId
      if (v.durationMinutes !== appointment.durationMinutes)
        patch.durationMinutes = v.durationMinutes
      if (v.assignedTo !== appointment.assignedTo) patch.assignedTo = v.assignedTo
      if ((v.notes || null) !== (appointment.notes || null)) patch.notes = v.notes
      if (Object.keys(patch).length === 0) {
        void navigate({ to: '/appointments/$id', params: { id: appointment.id } })
        return
      }
      await update.mutateAsync(appointmentUpdateSchema.parse(patch))
      void navigate({ to: '/appointments/$id', params: { id: appointment.id } })
    } catch (e) {
      handleError(e)
    }
  })

  return {
    editing,
    isAdmin,
    members,
    conflict,
    setConflict,
    leadSearch,
    setLeadSearch,
    propertySearch,
    setPropertySearch,
    form,
    errors,
    isSubmitting,
    leadField,
    propertyField,
    leadId,
    date,
    time,
    duration,
    skip,
    leads,
    properties,
    leadOptions,
    propertyOptions,
    leadLabel,
    propertyLabel,
    availability,
    requiresApproval,
    windows,
    outside,
    applySlot,
    onSubmit,
  }
}

export type AppointmentFormState = ReturnType<typeof useAppointmentForm>
