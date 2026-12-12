import { z } from 'zod'
import { isoDateTimeSchema, paginationQuerySchema, uuidSchema } from './common'
import { IMPORT_ENTITIES } from './import-fields'
import { LEAD_DATA_AUTHORIZATION_MESSAGE } from './leads'

/*
 * Importación masiva de propiedades, propietarios y leads desde CSV o Excel.
 * Permiso `imports:manage` (admin y asesor: los roles que hoy crean esas entidades).
 *
 *   POST /v1/imports                     multipart `file` + `entity` → 201 DataImport (`uploaded`,
 *                                        encabezados, muestra y mapeo automático)
 *   GET  /v1/imports                     ImportListQuery → Paginated<DataImport> (recientes primero)
 *   GET  /v1/imports/:id                 → DataImport (progreso y resultado)
 *   POST /v1/imports/:id/preview         ImportPreviewInput → ImportPreview (errores fila por fila)
 *   POST /v1/imports/:id/confirm         ImportConfirmInput → 202 DataImport (`queued`; 409 si ya
 *                                        hay otra importación en curso en la inmobiliaria)
 *   POST /v1/imports/:id/cancel          → DataImport (borrador o en cola: `cancelled`; en proceso:
 *                                        se detiene al terminar el lote actual)
 *   GET  /v1/imports/:id/rejections      → text/csv con las filas rechazadas y su motivo
 *   GET  /v1/imports/templates/:entity   ?format=csv|xlsx → plantilla descargable
 *
 * Flujo: subir → mapear columnas → vista previa → confirmar → trabajo en segundo plano por lotes
 * de `IMPORT_BATCH_SIZE` filas (RLS) → resultado. El archivo original se borra al terminar (o
 * al cancelar; los borradores abandonados, a las 24 h).
 */

export const importEntitySchema = z.enum(IMPORT_ENTITIES)

export const IMPORT_FORMATS = ['csv', 'xlsx'] as const
export type ImportFormat = (typeof IMPORT_FORMATS)[number]

/**
 * `uploaded`: archivo recibido, falta confirmar · `queued`: confirmada, en espera del trabajo ·
 * `processing` · `completed` · `failed` (error interno; lo ya procesado queda) · `cancelled`.
 */
export const IMPORT_STATUSES = [
  'uploaded',
  'queued',
  'processing',
  'completed',
  'failed',
  'cancelled',
] as const
export type ImportStatus = (typeof IMPORT_STATUSES)[number]
/** Estados "en curso": como mucho UNA importación así por inmobiliaria. */
export const IMPORT_ACTIVE_STATUSES = ['queued', 'processing'] as const

/** Duplicados (ya existen en la inmobiliaria): omitir (por defecto) o actualizar. */
export const IMPORT_DUPLICATE_MODES = ['skip', 'update'] as const
export type ImportDuplicateMode = (typeof IMPORT_DUPLICATE_MODES)[number]

/** Límites: 10 MB por archivo, 20.000 filas, 100 columnas; lotes de 500 filas. */
export const IMPORT_MAX_BYTES = 10 * 1024 * 1024
export const IMPORT_MAX_ROWS = 20_000
export const IMPORT_MAX_COLUMNS = 100
export const IMPORT_BATCH_SIZE = 500
/** Máximo de errores que devuelve la vista previa (el resto se cuenta). */
export const IMPORT_PREVIEW_MAX_ERRORS = 200

/** Mapeo campo → índice de columna (0..99) o `null` (no se importa). */
export const importMappingSchema = z
  .record(
    z.string().trim().min(1).max(40),
    z
      .number()
      .int()
      .min(0)
      .max(IMPORT_MAX_COLUMNS - 1)
      .nullable(),
  )
  .refine((m) => Object.keys(m).length <= 60, 'Demasiados campos')

export const importPreviewInputSchema = z.object({ mapping: importMappingSchema })
export type ImportPreviewInput = z.infer<typeof importPreviewInputSchema>

export const importConfirmInputSchema = z.object({
  mapping: importMappingSchema,
  duplicateMode: z.enum(IMPORT_DUPLICATE_MODES).default('skip'),
  /**
   * Leads (Ley 1581): la MISMA declaración del alta manual (`panel-registro`). Obligatoria
   * para importar leads; queda como evidencia por fila (canal `import`).
   */
  dataAuthorization: z.literal(true, { error: LEAD_DATA_AUTHORIZATION_MESSAGE }).optional(),
})
export type ImportConfirmInput = z.infer<typeof importConfirmInputSchema>

export const importListQuerySchema = paginationQuerySchema.extend({
  entity: importEntitySchema.optional(),
  /** `active` = en cola o en proceso. */
  status: z.enum([...IMPORT_STATUSES, 'active']).optional(),
})
export type ImportListQuery = z.infer<typeof importListQuerySchema>

export const importTemplateQuerySchema = z.object({
  format: z.enum(IMPORT_FORMATS).default('xlsx'),
})

export const importResultSchema = z.object({
  created: z.number().int(),
  /** Duplicados actualizados (modo `update`). */
  updated: z.number().int(),
  /** Duplicados omitidos (modo `skip`). */
  skipped: z.number().int(),
  rejected: z.number().int(),
})
export type ImportResult = z.infer<typeof importResultSchema>

export const dataImportSchema = z.object({
  id: uuidSchema,
  entity: importEntitySchema,
  status: z.enum(IMPORT_STATUSES),
  fileName: z.string(),
  format: z.enum(IMPORT_FORMATS),
  fileSize: z.number().int(),
  totalRows: z.number().int(),
  /** Encabezados del archivo y hasta 5 filas de muestra (solo mientras el archivo exista). */
  headers: z.array(z.string()),
  sample: z.array(z.array(z.string())),
  mapping: z.record(z.string(), z.number().int().nullable()),
  duplicateMode: z.enum(IMPORT_DUPLICATE_MODES),
  processedRows: z.number().int(),
  result: importResultSchema,
  cancelRequested: z.boolean(),
  /** Mensaje genérico si falló (nunca detalles internos). */
  error: z.string().nullable(),
  createdBy: z.object({ id: uuidSchema, fullName: z.string() }).nullable(),
  createdAt: isoDateTimeSchema,
  startedAt: isoDateTimeSchema.nullable(),
  finishedAt: isoDateTimeSchema.nullable(),
})
export type DataImport = z.infer<typeof dataImportSchema>

export const importRowErrorSchema = z.object({
  /** Fila del archivo (1 = encabezados; la primera de datos es la 2). */
  row: z.number().int(),
  /** Campo (clave de `IMPORT_FIELDS`) o `null` si es de la fila completa. */
  field: z.string().nullable(),
  message: z.string(),
})
export type ImportRowError = z.infer<typeof importRowErrorSchema>

export const importPreviewSchema = z.object({
  totalRows: z.number().int(),
  validRows: z.number().int(),
  invalidRows: z.number().int(),
  /** Filas repetidas dentro del mismo archivo (se rechaza la segunda aparición). */
  duplicatesInFile: z.number().int(),
  /** Filas válidas que ya existen en la inmobiliaria (se omiten o se actualizan). */
  existing: z.number().int(),
  /** Leads con el contacto excluido o con revocatoria: se rechazan. */
  excluded: z.number().int(),
  /** Campos obligatorios sin columna asignada. */
  missingRequired: z.array(z.string()),
  errors: z.array(importRowErrorSchema),
  /** Hay más errores de los devueltos. */
  errorsTruncated: z.boolean(),
})
export type ImportPreview = z.infer<typeof importPreviewSchema>
