import type { z } from 'zod'
import { leadListQuerySchema } from './leads'

/*
 * Exportación del LISTADO de leads a CSV: `GET /v1/leads/export` (permiso `leads:export_list`:
 * administrador y asesor; solo lectura no descarga). Acepta los MISMOS filtros y el mismo orden
 * del listado (sin página: baja todo lo que coincide, hasta el tope) y devuelve un CSV
 * (`text/csv`, `;` y BOM para Excel). Los datos de contacto salen igual que en el listado del rol
 * (`FIELD_POLICY`); queda en la auditoría (`lead.list_exported`). No es la exportación de un
 * titular (`lead-export.ts`, Ley 1581): esa trae TODO de una persona.
 */

export const leadListExportQuerySchema = leadListQuerySchema.omit({ page: true, pageSize: true })
export type LeadListExportQuery = z.infer<typeof leadListExportQuerySchema>

/** Tope de filas por descarga (más allá se avisa; se afina con filtros). */
export const LEAD_LIST_EXPORT_MAX = 5000
