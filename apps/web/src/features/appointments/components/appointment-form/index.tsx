import { Link } from '@tanstack/react-router'
import { UserRound } from 'lucide-react'
import { Controller } from 'react-hook-form'
import { EntityPicker } from '@/components/shared/entity-picker'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { FormField } from '@/components/ui/form-field'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { assistantClearanceRef } from '@/features/assistant/clearance'
import { ReadOnlyValue } from './read-only-value'
import { ScheduleCard } from './schedule-card'
import { NONE } from './schema'
import { type AppointmentFormProps, useAppointmentForm } from './use-appointment-form'

export { type AppointmentFormValues, appointmentFormSchema } from './schema'

export function AppointmentForm({ appointment, defaults }: AppointmentFormProps) {
  const state = useAppointmentForm({ appointment, defaults })
  const {
    editing,
    isAdmin,
    members,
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
    leads,
    properties,
    leadOptions,
    propertyOptions,
    leadLabel,
    propertyLabel,
    requiresApproval,
    onSubmit,
  } = state

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Cliente y propiedad</CardTitle>
          <CardDescription>¿Quién visita y qué inmueble?</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5 sm:grid-cols-2">
          <FormField label="Cliente (lead)" error={errors.leadId?.message}>
            {editing ? (
              <ReadOnlyValue
                icon={<UserRound className="size-4 text-muted-foreground" aria-hidden="true" />}
              >
                {leadLabel}
              </ReadOnlyValue>
            ) : (
              <EntityPicker
                title="Elegir cliente"
                value={leadField.field.value || null}
                onChange={(v) => leadField.field.onChange(v ?? '')}
                options={leadOptions}
                selectedLabel={leadLabel}
                search={leadSearch}
                onSearchChange={setLeadSearch}
                loading={leads.isFetching}
                placeholder="Buscar por nombre o teléfono"
                searchPlaceholder="Nombre, teléfono o correo…"
                emptyText="No hay leads con ese criterio"
              />
            )}
          </FormField>
          <FormField label="Propiedad (opcional)" error={errors.propertyId?.message}>
            <EntityPicker
              title="Elegir propiedad"
              value={propertyField.field.value}
              onChange={(v) => {
                propertyField.field.onChange(v)
                setConflict(null)
              }}
              options={propertyOptions}
              selectedLabel={propertyLabel}
              search={propertySearch}
              onSearchChange={setPropertySearch}
              loading={properties.isFetching}
              placeholder="Sin propiedad"
              searchPlaceholder="Título, zona o código…"
              emptyText="No hay propiedades con ese criterio"
              clearable
            />
          </FormField>
        </CardContent>
      </Card>

      <ScheduleCard state={state} />

      <Card>
        <CardHeader>
          <CardTitle>Detalles</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-5 sm:grid-cols-2">
          <FormField label="Asesor que atiende">
            <Controller
              control={form.control}
              name="assignedTo"
              render={({ field }) => (
                <Select
                  value={field.value ?? NONE}
                  onValueChange={(v) => field.onChange(v === NONE ? null : v)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>Sin asignar</SelectItem>
                    {members.map((u) => (
                      <SelectItem key={u.id} value={u.id}>
                        {u.fullName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          {!editing && (
            <FormField label="Estado inicial">
              <Controller
                control={form.control}
                name="status"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="scheduled">Agendada (por confirmar)</SelectItem>
                      <SelectItem value="confirmed">Confirmada con el cliente</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              />
            </FormField>
          )}
          <FormField label="Notas" className="sm:col-span-2" error={errors.notes?.message}>
            <Textarea
              rows={3}
              placeholder="Indicaciones para la visita…"
              {...form.register('notes')}
            />
          </FormField>
          {!editing && isAdmin && requiresApproval && (
            <Controller
              control={form.control}
              name="skipOwnerApproval"
              render={({ field }) => (
                <div className="flex items-start gap-3 sm:col-span-2">
                  <Checkbox
                    id="skip-owner-approval"
                    checked={field.value}
                    onCheckedChange={(c) => field.onChange(c === true)}
                  />
                  <Label
                    htmlFor="skip-owner-approval"
                    className="grid gap-1 font-normal leading-snug"
                  >
                    <span className="font-medium">Omitir la aprobación del propietario</span>
                    <span className="text-muted-foreground text-xs">
                      Solo administradores: úsalo si ya acordaste la visita directamente con él.
                    </span>
                  </Label>
                </div>
              )}
            />
          )}
        </CardContent>
      </Card>

      <div
        ref={assistantClearanceRef}
        className="sticky bottom-0 z-10 -mx-4 flex flex-col-reverse gap-2 border-t bg-background/90 px-4 py-3 backdrop-blur sm:mx-0 sm:flex-row sm:justify-end sm:rounded-2xl sm:border"
      >
        <Button variant="outline" asChild>
          {appointment ? (
            <Link to="/appointments/$id" params={{ id: appointment.id }}>
              Cancelar
            </Link>
          ) : (
            <Link to="/appointments">Cancelar</Link>
          )}
        </Button>
        <Button type="submit" loading={isSubmitting} disabled={!leadId && !editing}>
          {editing ? 'Guardar cambios' : 'Agendar cita'}
        </Button>
      </div>
    </form>
  )
}
