import { DAY_LABELS } from '@inmobiliaria/contracts'
import { CalendarDays, TriangleAlert } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { Controller } from 'react-hook-form'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { FormField } from '@/components/ui/form-field'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { slideUp } from '@/motion/presets'
import { DateTimePicker } from '../date-time-picker'
import { DURATIONS } from './schema'
import type { AppointmentFormState } from './use-appointment-form'

/** Tarjeta "Fecha y hora": horario del propietario, selector, avisos de conflicto y duración. */
export function ScheduleCard({ state }: { state: AppointmentFormState }) {
  const {
    form,
    errors,
    requiresApproval,
    availability,
    windows,
    outside,
    conflict,
    setConflict,
    applySlot,
    date,
    time,
    duration,
    isAdmin,
    skip,
  } = state
  return (
    <Card>
      <CardHeader>
        <CardTitle>Fecha y hora</CardTitle>
        <CardDescription>Hora de Colombia (America/Bogotá).</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <AnimatePresence initial={false}>
          {requiresApproval && (
            <m.div
              key="availability"
              variants={slideUp}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="grid gap-2 rounded-xl border border-gold/40 bg-gold/10 p-3 text-sm"
            >
              <p className="font-medium">
                {availability.data?.ownerName ?? 'El propietario'} aprueba cada visita
              </p>
              {windows.length > 0 ? (
                <>
                  <p className="text-muted-foreground">
                    Dentro de su horario la cita queda «Pendiente de aprobación» hasta que responda.
                  </p>
                  <ul className="flex flex-wrap gap-1.5" aria-label="Horario del propietario">
                    {(availability.data?.slots ?? []).map((s) => (
                      <li key={`${s.dayOfWeek}-${s.start}`}>
                        <button
                          type="button"
                          onClick={() => applySlot(s.dayOfWeek, s.start)}
                          className="rounded-full border border-success/40 bg-card px-2.5 py-0.5 text-xs transition-colors hover:bg-success/10"
                        >
                          {DAY_LABELS[s.dayOfWeek] ?? s.day} {s.start}–{s.end}
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="text-muted-foreground">
                  No registró horarios: cualquier hora queda pendiente de su aprobación.
                </p>
              )}
            </m.div>
          )}
        </AnimatePresence>

        <FormField label="Día y hora" error={errors.date?.message ?? errors.time?.message}>
          <DateTimePicker
            value={{ date, time }}
            onChange={(v) => {
              form.setValue('date', v.date, { shouldValidate: !!errors.date, shouldDirty: true })
              form.setValue('time', v.time, { shouldValidate: !!v.time, shouldDirty: true })
              setConflict(null)
            }}
            windows={requiresApproval ? windows : undefined}
            durationMinutes={duration}
          />
        </FormField>

        <AnimatePresence initial={false}>
          {(outside || conflict) && (
            <m.div
              key="warning"
              role="alert"
              variants={slideUp}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="flex gap-3 rounded-xl border border-warning/50 bg-warning/12 p-3 text-sm"
            >
              <TriangleAlert
                className="mt-0.5 size-4 shrink-0 text-warning-foreground dark:text-warning"
                aria-hidden="true"
              />
              <div className="grid gap-2">
                <p className="font-medium">Fuera del horario del propietario</p>
                <p className="text-muted-foreground">
                  {isAdmin && skip
                    ? 'Como administrador omitirás la aprobación del propietario.'
                    : 'No se podrá agendar a esa hora. Elige uno de sus horarios disponibles:'}
                </p>
                {!(isAdmin && skip) && (
                  <div className="flex flex-wrap gap-1.5">
                    {(conflict?.slots ?? availability.data?.slots ?? []).map((s) => (
                      <Button
                        key={`${s.dayOfWeek}-${s.start}`}
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => applySlot(s.dayOfWeek, s.start)}
                      >
                        <CalendarDays />
                        {DAY_LABELS[s.dayOfWeek] ?? s.day} {s.start}–{s.end}
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            </m.div>
          )}
        </AnimatePresence>

        <FormField label="Duración" className="max-w-xs">
          <Controller
            control={form.control}
            name="durationMinutes"
            render={({ field }) => (
              <Select value={String(field.value)} onValueChange={(v) => field.onChange(Number(v))}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DURATIONS.map((d) => (
                    <SelectItem key={d} value={String(d)}>
                      {d < 60
                        ? `${d} minutos`
                        : d === 60
                          ? '1 hora'
                          : `${d / 60} horas`.replace('.5', ',5')}
                    </SelectItem>
                  ))}
                  {!DURATIONS.includes(field.value as (typeof DURATIONS)[number]) && (
                    <SelectItem value={String(field.value)}>{field.value} minutos</SelectItem>
                  )}
                </SelectContent>
              </Select>
            )}
          />
        </FormField>
      </CardContent>
    </Card>
  )
}
