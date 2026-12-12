import { z } from 'zod'
import { isoDateTimeSchema, paginationQuerySchema, uuidSchema } from '../common'
import { ASSISTANT_VERSION_SOURCES } from '../enums'
import { assistantConfigSchema } from './config'
import { ASSISTANT_CONFIG_NOTICES } from './migrate'
import { ASSISTANT_NODE_IDS } from './nodes'

/*
 * Rutas del módulo del asistente (`assistant:configure`, solo admin; resto de actores → 404):
 *   GET   /v1/assistant                           → AssistantState (siembra la v1 en la primera visita)
 *   PUT   /v1/assistant/draft                     AssistantDraftPutInput → AssistantState
 *   PATCH /v1/assistant/draft/nodes/:node         AssistantDraftNodePatchInput → AssistantState
 *   POST  /v1/assistant/draft/discard             AssistantRevisionInput → AssistantState
 *   POST  /v1/assistant/publish                   AssistantPublishInput → AssistantState
 *   GET   /v1/assistant/versions                  ?page&pageSize → Paginated<AssistantVersionSummary>
 *   GET   /v1/assistant/versions/:id              ?against=<id> → AssistantVersionDetail
 *   POST  /v1/assistant/versions/:id/restore      AssistantRestoreInput → AssistantState
 *   POST  /v1/assistant/test-chat · /test-chat/reset · /knowledge/search-test (paquete B)
 * Toda escritura lleva `expectedRevision` (revisión del borrador que el panel tiene en pantalla):
 * si otra persona guardó antes → 409 `CONFLICT` con `details.reason = 'DRAFT_CONFLICT'`.
 */

export const ASSISTANT_DRAFT_CONFLICT = 'DRAFT_CONFLICT'
export const ASSISTANT_NOTE_MIN = 3
export const ASSISTANT_NOTE_MAX = 300

export const assistantNodeIdSchema = z.enum(ASSISTANT_NODE_IDS)

const actorSchema = z.object({ id: uuidSchema, fullName: z.string() })
const revisionSchema = z.number().int().nonnegative()
const noteSchema = z
  .string()
  .trim()
  .min(ASSISTANT_NOTE_MIN, `La nota debe tener al menos ${ASSISTANT_NOTE_MIN} caracteres`)
  .max(ASSISTANT_NOTE_MAX, `Máximo ${ASSISTANT_NOTE_MAX} caracteres`)

export const assistantVersionSummarySchema = z.object({
  id: uuidSchema,
  number: z.number().int().positive(),
  note: z.string(),
  source: z.enum(ASSISTANT_VERSION_SOURCES),
  restoredFromId: uuidSchema.nullable(),
  /** Número de la versión restaurada (si `source = restore`). */
  restoredFromNumber: z.number().int().positive().nullable(),
  createdBy: actorSchema.nullable(),
  createdAt: isoDateTimeSchema,
  isPublished: z.boolean(),
})
export type AssistantVersionSummary = z.infer<typeof assistantVersionSummarySchema>

/** Diferencia de un campo entre dos configuraciones (valores tal cual; la web los formatea). */
export const assistantDiffEntrySchema = z.object({
  node: assistantNodeIdSchema,
  field: z.string(),
  /** `nodes.<nodo>.<campo>`. */
  path: z.string(),
  label: z.string(),
  before: z.unknown(),
  after: z.unknown(),
})
export type AssistantDiffEntry = z.infer<typeof assistantDiffEntrySchema>

export const assistantVersionDetailSchema = assistantVersionSummarySchema.extend({
  config: assistantConfigSchema,
  /** Versión contra la que se calculó `diff` (`?against=` o la anterior); nulo en la v1. */
  against: z.object({ id: uuidSchema, number: z.number().int().positive() }).nullable(),
  diff: z.array(assistantDiffEntrySchema),
})
export type AssistantVersionDetail = z.infer<typeof assistantVersionDetailSchema>

export const assistantStateSchema = z.object({
  draft: assistantConfigSchema,
  draftRevision: revisionSchema,
  /** Versión desde la que se editó el borrador (para "Ver cambios"). */
  draftBaseVersionId: uuidSchema.nullable(),
  draftUpdatedAt: isoDateTimeSchema.nullable(),
  draftUpdatedBy: actorSchema.nullable(),
  published: assistantVersionSummarySchema.nullable(),
  /** Nodos del borrador que difieren de la publicada ("N cambios sin publicar"). */
  changedNodes: z.array(assistantNodeIdSchema),
  /** Avisos de lectura (p. ej. instrucciones anteriores cortadas al tope). */
  notices: z.array(z.enum(ASSISTANT_CONFIG_NOTICES)),
})
export type AssistantState = z.infer<typeof assistantStateSchema>

export const assistantRevisionInputSchema = z.object({ expectedRevision: revisionSchema })
export type AssistantRevisionInput = z.infer<typeof assistantRevisionInputSchema>

/** Reemplaza el borrador completo (se valida con todas las reglas entre nodos). */
export const assistantDraftPutSchema = z.object({
  expectedRevision: revisionSchema,
  config: z.record(z.string(), z.unknown()),
})
export type AssistantDraftPutInput = z.infer<typeof assistantDraftPutSchema>

/**
 * Guarda UN nodo: `values` es parcial (sin defaults: no pisa lo que no se envía) y se valida
 * contra el esquema del nodo y las reglas entre nodos sobre el borrador ya fusionado.
 */
export const assistantDraftNodePatchSchema = z.object({
  expectedRevision: revisionSchema,
  values: z.record(z.string(), z.unknown()),
})
export type AssistantDraftNodePatchInput = z.infer<typeof assistantDraftNodePatchSchema>

export const assistantPublishSchema = z.object({
  expectedRevision: revisionSchema,
  note: noteSchema,
})
export type AssistantPublishInput = z.infer<typeof assistantPublishSchema>

/**
 * Volver a una versión: `publish` = nueva versión N+1 copia de la elegida (el borrador pasa a
 * ser esa copia); `draft` = solo lleva esa configuración al borrador, sin publicar.
 */
export const assistantRestoreSchema = z
  .object({
    expectedRevision: revisionSchema,
    mode: z.enum(['publish', 'draft']).default('publish'),
    note: noteSchema.optional(),
  })
  .refine((v) => v.mode === 'draft' || v.note !== undefined, {
    path: ['note'],
    message: 'Escribe una nota para publicar',
  })
export type AssistantRestoreInput = z.infer<typeof assistantRestoreSchema>

export const assistantVersionsQuerySchema = paginationQuerySchema
export const assistantVersionQuerySchema = z.object({ against: uuidSchema.optional() })
