import { z } from 'zod'
import { isoDateTimeSchema, paginationQuerySchema, userRefSchema, uuidSchema } from './common'
import { AUDIT_ACTOR_TYPES } from './enums'

/*
 * Bitácora de auditoría del tenant (solo lectura; la escribe la API en cada mutación).
 *   GET /v1/audit-log        AuditLogListQuery → Paginated<AuditLogEntry>   (admin)
 * Orden: más recientes primero. `diff` nunca contiene secretos (la API los enmascara).
 */

export const auditActorTypeSchema = z.enum(AUDIT_ACTOR_TYPES)

export const auditLogListQuerySchema = paginationQuerySchema
  .extend({
    /** Entidad exacta (`property`, `lead`, `owner`, `user`…). */
    entity: z.string().trim().min(1).max(60).optional(),
    entityId: z.string().trim().min(1).max(100).optional(),
    /** Acción exacta (`lead.updated`) o prefijo terminado en punto (`lead.`). */
    action: z.string().trim().min(1).max(80).optional(),
    actorUserId: uuidSchema.optional(),
    actorType: auditActorTypeSchema.optional(),
    from: isoDateTimeSchema.optional(),
    to: isoDateTimeSchema.optional(),
  })
  .refine((q) => !q.from || !q.to || Date.parse(q.from) <= Date.parse(q.to), {
    message: 'La fecha inicial debe ser anterior a la final',
    path: ['to'],
  })
export type AuditLogListQuery = z.infer<typeof auditLogListQuerySchema>

export const auditLogEntrySchema = z.object({
  id: uuidSchema,
  action: z.string(),
  entity: z.string(),
  entityId: z.string().nullable(),
  actorType: auditActorTypeSchema,
  actor: userRefSchema.nullable(),
  diff: z.record(z.string(), z.unknown()).nullable(),
  ip: z.string().nullable(),
  createdAt: isoDateTimeSchema,
})
export type AuditLogEntry = z.infer<typeof auditLogEntrySchema>
