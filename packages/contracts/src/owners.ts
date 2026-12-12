import { z } from 'zod'
import {
  hasSomeKey,
  isoDateTimeSchema,
  NOTHING_TO_UPDATE_CHECK,
  optionalEmailSchema,
  optionalText,
  paginationQuerySchema,
  phoneE164Schema,
  queryBooleanSchema,
  sortOrderSchema,
  timeHHMMSchema,
  uuidSchema,
} from './common'
import { CONTACT_PREFERENCES, OPERATION_TYPES, PROPERTY_STATUSES } from './enums'

/*
 * Propietarios y su disponibilidad para visitas.
 *   GET    /v1/owners                       OwnerListQuery → Paginated<OwnerListItem>
 *   GET    /v1/owners/:id                   → OwnerDetail (con disponibilidad y propiedades)
 *   POST   /v1/owners                       OwnerCreateInput → 201 OwnerDetail   (owners:write; 409 si el teléfono existe)
 *   PATCH  /v1/owners/:id                   OwnerUpdateInput → OwnerDetail
 *   DELETE /v1/owners/:id                   → Deleted (owners:write = admin y agent; sus propiedades
 *                                            quedan sin propietario, no se borra nada más)
 *   GET    /v1/owners/:id/availability      → OwnerAvailability { slots, requiresVisitApproval }
 *   PUT    /v1/owners/:id/availability      AvailabilityReplaceInput → { slots, requiresVisitApproval }
 *       Reemplazo ATÓMICO (una transacción; v1 borraba e insertaba desde el navegador).
 *       Si no se envía `requiresVisitApproval`, queda `slots.length > 0` (regla de v1:
 *       sin horarios = citas abiertas, sin restricción).
 *   GET    /v1/properties/:id/owner-availability → OwnerAvailabilitySummary (para agendar)
 *
 * O-2: `contactPhones` = teléfonos adicionales con etiqueta (`[{label, phone}]`).
 */

export const contactPreferenceSchema = z.enum(CONTACT_PREFERENCES)
export type ContactPreference = z.infer<typeof contactPreferenceSchema>

export const DAY_LABELS = [
  'Domingo',
  'Lunes',
  'Martes',
  'Miércoles',
  'Jueves',
  'Viernes',
  'Sábado',
] as const

export const contactPhoneSchema = z.object({
  label: z.string().trim().min(1, 'Etiqueta requerida').max(40),
  phone: phoneE164Schema,
})
export type ContactPhone = z.infer<typeof contactPhoneSchema>

const ownerFields = {
  name: z
    .string()
    .trim()
    .min(2, 'El nombre debe tener al menos 2 caracteres')
    .max(120, 'Máximo 120 caracteres'),
  phone: phoneE164Schema,
  email: optionalEmailSchema,
  contactPhones: z.array(contactPhoneSchema).max(10, 'Máximo 10 teléfonos adicionales'),
  contactPreference: z
    .array(contactPreferenceSchema)
    .min(1, 'Selecciona al menos una preferencia de contacto'),
  availabilityNotes: optionalText(2000),
  requiresVisitApproval: z.boolean(),
}

export const ownerCreateSchema = z.object({
  ...ownerFields,
  contactPhones: ownerFields.contactPhones.default([]),
  contactPreference: ownerFields.contactPreference.default(['whatsapp']),
  requiresVisitApproval: z.boolean().default(false),
})
export type OwnerCreateInput = z.infer<typeof ownerCreateSchema>

export const ownerUpdateSchema = z
  .object(ownerFields)
  .partial()
  .refine(hasSomeKey, NOTHING_TO_UPDATE_CHECK)
export type OwnerUpdateInput = z.infer<typeof ownerUpdateSchema>

export const ownerListQuerySchema = paginationQuerySchema.extend({
  /** Nombre, teléfono o correo. */
  search: z.string().trim().max(100).optional(),
  requiresVisitApproval: queryBooleanSchema.optional(),
  sort: z.enum(['name', 'createdAt']).default('name'),
  order: sortOrderSchema.default('asc'),
})
export type OwnerListQuery = z.infer<typeof ownerListQuerySchema>

export const availabilitySlotSchema = z
  .object({
    dayOfWeek: z.number().int().min(0, 'Día 0 (domingo) a 6 (sábado)').max(6),
    startTime: timeHHMMSchema,
    endTime: timeHHMMSchema,
  })
  .refine((s) => s.endTime > s.startTime, {
    message: 'La hora final debe ser posterior a la inicial',
    path: ['endTime'],
  })
export type AvailabilitySlot = z.infer<typeof availabilitySlotSchema>

/** Franja guardada (con id). */
export const availabilitySlotRowSchema = z.object({
  id: uuidSchema,
  dayOfWeek: z.number().int().min(0).max(6),
  startTime: timeHHMMSchema,
  endTime: timeHHMMSchema,
  isActive: z.boolean(),
})
export type AvailabilitySlotRow = z.infer<typeof availabilitySlotRowSchema>

/** Respuesta de `GET/PUT /v1/owners/:id/availability`: franjas guardadas y si exige aprobación. */
export const ownerAvailabilitySchema = z.object({
  slots: z.array(availabilitySlotRowSchema),
  requiresVisitApproval: z.boolean(),
})
export type OwnerAvailability = z.infer<typeof ownerAvailabilitySchema>

export const availabilityReplaceSchema = z
  .object({
    slots: z.array(availabilitySlotSchema).max(100, 'Máximo 100 franjas'),
    requiresVisitApproval: z.boolean().optional(),
  })
  .refine(
    ({ slots }) => {
      const sorted = [...slots].sort(
        (a, b) => a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime),
      )
      for (let i = 1; i < sorted.length; i++) {
        const prev = sorted[i - 1]
        const cur = sorted[i]
        if (prev && cur && prev.dayOfWeek === cur.dayOfWeek && cur.startTime < prev.endTime) {
          return false
        }
      }
      return true
    },
    { message: 'Hay franjas que se cruzan el mismo día', path: ['slots'] },
  )
export type AvailabilityReplaceInput = z.infer<typeof availabilityReplaceSchema>

export const ownerSchema = z.object({
  id: uuidSchema,
  tenantId: uuidSchema,
  name: z.string(),
  phone: z.string(),
  email: z.string().nullable(),
  contactPhones: z.array(z.object({ label: z.string(), phone: z.string() })),
  contactPreference: z.array(contactPreferenceSchema),
  availabilityNotes: z.string().nullable(),
  requiresVisitApproval: z.boolean(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
})
export type Owner = z.infer<typeof ownerSchema>

export const ownerListItemSchema = ownerSchema.extend({
  propertyCount: z.number().int().nonnegative(),
})
export type OwnerListItem = z.infer<typeof ownerListItemSchema>

export const ownerPropertyRefSchema = z.object({
  id: uuidSchema,
  propertyCode: z.string().nullable(),
  title: z.string(),
  status: z.enum(PROPERTY_STATUSES),
  operationType: z.enum(OPERATION_TYPES),
  price: z.number(),
})

export const ownerDetailSchema = ownerSchema.extend({
  availability: z.array(availabilitySlotRowSchema),
  properties: z.array(ownerPropertyRefSchema),
})
export type OwnerDetail = z.infer<typeof ownerDetailSchema>

/** Franja legible para agendar (misma forma que el 409 del bot-gateway). */
export const availableSlotSchema = z.object({
  day: z.string(),
  dayOfWeek: z.number().int().min(0).max(6),
  start: timeHHMMSchema,
  end: timeHHMMSchema,
})

export const ownerAvailabilitySummarySchema = z.object({
  requiresApproval: z.boolean(),
  ownerName: z.string().nullable(),
  slots: z.array(availableSlotSchema),
})
export type OwnerAvailabilitySummary = z.infer<typeof ownerAvailabilitySummarySchema>
