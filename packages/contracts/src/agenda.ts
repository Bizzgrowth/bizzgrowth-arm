import { z } from 'zod'
import { isoDateSchema, optionalText, timeHHMMSchema, uuidSchema } from './common'
import { type AvailabilitySlot, availabilitySlotSchema } from './owners'

/*
 * AGENDA CONFIGURABLE (ASISTENTE-CONFIGURABLE.md §7.4–7.7). Lo que el asistente puede
 * ofrecer se edita en el panel y aplica AL INSTANTE (cada consulta lee la base, sin caché):
 *
 *   cupo libre = horario del equipo o del asesor ∩ horario de visitas del inmueble (si tiene)
 *                ∩ horario del propietario (si tiene) − fechas especiales cerradas − festivos
 *                (nodo «Horario») − citas − bloqueos − anticipación, hasta el horizonte.
 *   Una APERTURA especial (p. ej. un domingo de feria) reemplaza ese día el horario del equipo,
 *   el de cada asesor y el de visitas de cada inmueble (y abre aunque sea festivo); el horario
 *   del propietario y los bloqueos de cada asesor siguen restringiendo.
 *
 * Horarios de visita (sala de ventas, apartamento modelo, edificio): un horario con nombre se
 * comparte entre varias propiedades (el modelo no tiene «proyecto» ni «edificio»: así un
 * proyecto con muchas unidades se edita una sola vez). Sin horario = sin restricción propia
 * (manda el horario del equipo o del asesor).
 *
 *   GET    /v1/agenda/visit-schedules              → { items: VisitSchedule[] } (properties:read)
 *   POST   /v1/agenda/visit-schedules              VisitScheduleInput → 201 VisitSchedule (properties:write)
 *   PUT    /v1/agenda/visit-schedules/:id          VisitScheduleInput → VisitSchedule (properties:write)
 *   DELETE /v1/agenda/visit-schedules/:id          → Deleted (properties:write)
 *   PUT    /v1/properties/:id/visit-schedule       PropertyVisitScheduleInput → PropertyVisitSchedule (properties:write)
 *   GET    /v1/agenda/special-dates                SpecialDatesQuery → { items: SpecialDate[] } (appointments:read)
 *   PUT    /v1/agenda/special-dates/:date          SpecialDateInput → SpecialDate (settings:manage)
 *   DELETE /v1/agenda/special-dates/:date          → Deleted (settings:manage)
 *   GET    /v1/agenda/preview                      AgendaPreviewQuery → AgendaPreview (appointments:read)
 */

/** ¿Hay franjas del mismo día que se cruzan? (los bordes que se tocan no cuentan). */
export function hasOverlappingSlots(slots: readonly AvailabilitySlot[]): boolean {
  const sorted = [...slots].sort(
    (a, b) => a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime),
  )
  return sorted.some((cur, i) => {
    const prev = sorted[i - 1]
    return Boolean(prev && prev.dayOfWeek === cur.dayOfWeek && cur.startTime < prev.endTime)
  })
}

const weekSlotsSchema = z
  .array(availabilitySlotSchema)
  .max(42, 'Máximo 42 franjas')
  .refine((s) => !hasOverlappingSlots(s), 'Hay franjas que se cruzan el mismo día')

/** Franja semanal guardada (misma forma que la del propietario y la del asesor). */
export const weekSlotSchema = z.object({
  dayOfWeek: z.number().int().min(0).max(6),
  startTime: timeHHMMSchema,
  endTime: timeHHMMSchema,
})
export type WeekSlot = z.infer<typeof weekSlotSchema>

// --- Horarios de visita por inmueble o proyecto ------------------------------------------------

export const visitScheduleInputSchema = z.object({
  name: z.string().trim().min(2, 'Mínimo 2 caracteres').max(80, 'Máximo 80 caracteres'),
  /** Días y franjas en que se puede visitar (vacío = ningún día). */
  slots: weekSlotsSchema,
  /** Si viene, REEMPLAZA las propiedades que usan este horario. */
  propertyIds: z.array(uuidSchema).max(500, 'Máximo 500 propiedades').optional(),
  /** false = desactivado (se conserva; sus propiedades quedan sin restricción propia). */
  isActive: z.boolean().default(true),
})
export type VisitScheduleInput = z.infer<typeof visitScheduleInputSchema>

export const visitSchedulePropertySchema = z.object({
  id: uuidSchema,
  title: z.string(),
  propertyCode: z.string().nullable(),
})
export type VisitScheduleProperty = z.infer<typeof visitSchedulePropertySchema>

export const visitScheduleSchema = z.object({
  id: uuidSchema,
  name: z.string(),
  slots: z.array(weekSlotSchema),
  isActive: z.boolean(),
  properties: z.array(visitSchedulePropertySchema),
  updatedAt: z.string(),
})
export type VisitSchedule = z.infer<typeof visitScheduleSchema>

export const propertyVisitScheduleInputSchema = z.object({
  /** null = sin horario propio (manda el del equipo o del asesor). */
  visitScheduleId: uuidSchema.nullable(),
})
export type PropertyVisitScheduleInput = z.infer<typeof propertyVisitScheduleInputSchema>

export const propertyVisitScheduleSchema = z.object({
  propertyId: uuidSchema,
  visitScheduleId: uuidSchema.nullable(),
})
export type PropertyVisitSchedule = z.infer<typeof propertyVisitScheduleSchema>

// --- Fechas especiales de la inmobiliaria ------------------------------------------------------

export const SPECIAL_DATE_KINDS = ['closed', 'open'] as const
export type SpecialDateKind = (typeof SPECIAL_DATE_KINDS)[number]

export const SPECIAL_DATE_KIND_LABELS: Record<SpecialDateKind, string> = {
  closed: 'Cerrado',
  open: 'Apertura especial',
}

export const specialDateParamSchema = z.object({ date: isoDateSchema })

export const specialDateInputSchema = z
  .object({
    kind: z.enum(SPECIAL_DATE_KINDS),
    /** Solo para `open`: franja de ese día. */
    startTime: timeHHMMSchema.nullable().optional(),
    endTime: timeHHMMSchema.nullable().optional(),
    note: optionalText(200),
    /** false = desactivada (se conserva pero no aplica a la agenda). */
    isActive: z.boolean().default(true),
  })
  .superRefine((v, ctx) => {
    if (v.kind !== 'open') return
    if (!v.startTime || !v.endTime) {
      ctx.addIssue({
        code: 'custom',
        message: 'Indica el horario de la apertura',
        path: ['endTime'],
      })
    } else if (v.endTime <= v.startTime) {
      ctx.addIssue({
        code: 'custom',
        message: 'La hora final debe ser posterior a la inicial',
        path: ['endTime'],
      })
    }
  })
export type SpecialDateInput = z.infer<typeof specialDateInputSchema>

export const specialDateSchema = z.object({
  date: isoDateSchema,
  kind: z.enum(SPECIAL_DATE_KINDS),
  startTime: timeHHMMSchema.nullable(),
  endTime: timeHHMMSchema.nullable(),
  note: z.string().nullable(),
  isActive: z.boolean(),
})
export type SpecialDate = z.infer<typeof specialDateSchema>

export const specialDatesQuerySchema = z.object({
  /** Por defecto: hoy (zona de la inmobiliaria). */
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
})
export type SpecialDatesQuery = z.infer<typeof specialDatesQuerySchema>

// --- Vista combinada «¿cuándo se pueden agendar visitas?» --------------------------------------

export const agendaPreviewQuerySchema = z.object({
  propertyId: uuidSchema.optional(),
  /** Asesor fijo (si no: cualquiera libre, como el asistente). */
  assignedTo: uuidSchema.optional(),
  dateFrom: isoDateSchema.optional(),
  days: z.coerce.number().int().min(1).max(31).default(14),
})
export type AgendaPreviewQuery = z.infer<typeof agendaPreviewQuerySchema>

export const AGENDA_DAY_STATUSES = [
  /** Hay cupos libres: el asistente los puede ofrecer. */
  'open',
  /** Hay horario pero ningún cupo libre (ocupado, anticipación o fuera del horizonte). */
  'full',
  'closed_holiday',
  'closed_special',
  /** Ese día no hay horario en alguna de las capas (equipo/asesor, inmueble o propietario). */
  'no_hours',
] as const
export type AgendaDayStatus = (typeof AGENDA_DAY_STATUSES)[number]

export const AGENDA_LAYERS = ['advisors', 'property', 'owner'] as const
export type AgendaLayer = (typeof AGENDA_LAYERS)[number]

export const timeRangeSchema = z.object({ start: timeHHMMSchema, end: timeHHMMSchema })
export type TimeRange = z.infer<typeof timeRangeSchema>

export const agendaPreviewDaySchema = z.object({
  date: isoDateSchema,
  dayOfWeek: z.number().int().min(0).max(6),
  status: z.enum(AGENDA_DAY_STATUSES),
  holiday: z.boolean(),
  special: specialDateSchema.nullable(),
  /** Horario efectivo de visitas de ese día (todas las capas, sin contar lo ocupado). */
  windows: z.array(timeRangeSchema),
  /** Horas de inicio que el asistente ofrecería ahora (`HH:MM`). */
  free: z.array(timeHHMMSchema),
  /** Inicios del horario que ya no sirven por citas o bloqueos. */
  taken: z.number().int().min(0),
  /**
   * Capas SIN ninguna franja ese día (por qué no hay horario): `advisors` (ningún asesor ni el
   * horario del equipo), `property` (el horario del inmueble), `owner` (el propietario). Vacío y
   * sin `windows` = cada capa abre ese día pero sus horas no coinciden.
   */
  missing: z.array(z.enum(AGENDA_LAYERS)),
})
export type AgendaPreviewDay = z.infer<typeof agendaPreviewDaySchema>

const layerWeekSchema = z.object({ slots: z.array(weekSlotSchema) })

export const agendaPreviewSchema = z.object({
  timezone: z.string(),
  /** El nodo «Agendamiento» del asistente está activo (si no, el asistente no agenda). */
  schedulingEnabled: z.boolean(),
  durationMinutes: z.number().int().positive(),
  bufferMinutes: z.number().int().min(0),
  minNoticeHours: z.number().min(0),
  horizonDays: z.number().int().positive(),
  holidaysClosed: z.boolean(),
  layers: z.object({
    team: z.object({ days: z.array(z.number().int()), start: timeHHMMSchema, end: timeHHMMSchema }),
    /** Asesores que pueden tomar la visita (el fijo o todos los activos). */
    advisors: z.array(
      z.object({
        id: uuidSchema,
        name: z.string(),
        usesTeamHours: z.boolean(),
        slots: z.array(weekSlotSchema),
      }),
    ),
    property: z
      .object({
        id: uuidSchema,
        title: z.string(),
        schedule: layerWeekSchema.extend({ id: uuidSchema, name: z.string() }).nullable(),
      })
      .nullable(),
    owner: layerWeekSchema.extend({ name: z.string() }).nullable(),
  }),
  days: z.array(agendaPreviewDaySchema),
})
export type AgendaPreview = z.infer<typeof agendaPreviewSchema>
