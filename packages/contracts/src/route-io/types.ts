import { z } from 'zod'
import { deletedSchema, itemsSchema, paginatedSchema } from '../common'

/*
 * Piezas del registro ROUTE_IO: qué ENTRA y qué SALE de cada ruta, con los esquemas de
 * contracts. Ver `route-io.ts` (el registro y cómo se usa).
 */

/** Respuesta JSON en el sobre `{ success: true, data }` (salvo `raw`). */
export interface JsonResponse<S extends z.ZodType = z.ZodType> {
  kind: 'json'
  /** Esquema de `data`. */
  schema: S
  /** Código de éxito habitual si no es 200 (201 creado, 202 en cola…). */
  status?: 200 | 201 | 202
  /** Lista paginada `{ items, total, page, pageSize, totalPages }` (acepta `page`/`pageSize`). */
  paginated?: true
  /** La respuesta NO va en el sobre `{success,data}` (documento OpenAPI). */
  raw?: true
}

/** Respuesta que no es JSON: SSE, protocolo tus, archivo descargable o imagen privada. */
export interface NonJsonResponse {
  kind: 'stream' | 'protocol' | 'file' | 'empty'
  reason: string
  status?: 200 | 202 | 204
}

export type RouteResponse = JsonResponse | NonJsonResponse

export interface RouteIo {
  /** Cuerpo JSON que acepta la API (el mismo esquema que usa `validate('json', …)`). */
  body?: z.ZodType
  /**
   * Cuerpo según el parámetro `:kind` de la ruta (integraciones): `{ [kind]: esquema }`.
   * Se usa en vez de `body` cuando cada valor del parámetro tiene su propio contrato.
   */
  bodyByKind?: Readonly<Record<string, z.ZodType>>
  /** Cuerpo `multipart/form-data`: campos que lee la API (archivos incluidos). */
  multipart?: readonly string[]
  /** Query string que acepta la API (`validate('query', …)`). */
  query?: z.ZodType
  /** Lo que responde en caso de éxito. */
  response?: RouteResponse
}

/** `data` = el esquema. */
export const json = <S extends z.ZodType>(
  schema: S,
  extra: Omit<JsonResponse<S>, 'kind' | 'schema'> = {},
): JsonResponse<S> => ({ kind: 'json', schema, ...extra })

/** 201 con el recurso creado. */
export const created = <S extends z.ZodType>(schema: S): JsonResponse<S> =>
  json(schema, { status: 201 })

/** `data` = `{ items: T[] }` (lista completa, sin paginar). */
export const items = <S extends z.ZodType>(item: S) => json(itemsSchema(item))

/** `data` = página `{ items, total, page, pageSize, totalPages }`. */
export const page = <S extends z.ZodType>(item: S) =>
  json(paginatedSchema(item), { paginated: true })

/** `data` = `{ id, deleted: true }`. */
export const deleted = json(deletedSchema)

/** Respuesta sin JSON. */
export const nonJson = (
  kind: NonJsonResponse['kind'],
  reason: string,
  status?: NonJsonResponse['status'],
): NonJsonResponse => (status ? { kind, reason, status } : { kind, reason })

/** Subida tus (las 6 variantes de método comparten la misma descripción). */
export const TUS = nonJson('protocol', 'protocolo tus 1.0 (subidas reanudables)')

/** Valida que un bloque del registro cumpla `RouteIo` sin perder sus tipos exactos. */
export const defineRoutes = <const T extends Readonly<Record<string, RouteIo>>>(routes: T): T =>
  routes

/** `{ deleted: number }` (borrados en bloque). */
export const deletedCountSchema = z.object({ deleted: z.number().int().nonnegative() })
