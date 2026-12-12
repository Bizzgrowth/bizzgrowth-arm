import { z } from 'zod'
import { isoDateTimeSchema } from './common'

/*
 * BÚSQUEDA EN INTERNET DEL COPILOTO (docs/arquitectura/COPILOTO.md §13). Solo el EQUIPO
 * autorizado por WhatsApp («¿a cuánto está el m² en Chía?», «busca proyectos de la competencia en
 * Chía»); nunca los clientes (el Empleado IA de clientes no tiene esta herramienta). Busca en el
 * SearXNG PROPIO (servicio `searxng`, red interna) y la IA responde citando las fuentes.
 *
 * Apagada por defecto: el administrador la enciende y fija el tope diario de la inmobiliaria.
 *   GET /v1/tenant/copilot/web → CopilotWebState   (settings:manage)
 *   PUT /v1/tenant/copilot/web   CopilotWebConfig → CopilotWebState
 * Se guarda en `message_formats` (kind `copilot_web`); sin fila = valores por defecto.
 */

export const COPILOT_WEB_DEFAULTS = { tenantDaily: 30 } as const

export const copilotWebConfigSchema = z.strictObject({
  /** Interruptor «Búsqueda en internet» de la inmobiliaria (cualquier persona del copiloto). */
  enabled: z.boolean().default(false),
  /** Búsquedas de todo el equipo en 24 h (cada una = una llamada a la IA ya configurada). */
  tenantDaily: z.number().int().min(1).max(500).default(COPILOT_WEB_DEFAULTS.tenantDaily),
})
export type CopilotWebConfig = z.infer<typeof copilotWebConfigSchema>
export type CopilotWebConfigInput = z.input<typeof copilotWebConfigSchema>
export const defaultCopilotWebConfig = (): CopilotWebConfig => copilotWebConfigSchema.parse({})

export const copilotWebStateSchema = z.object({
  config: copilotWebConfigSchema,
  /** Fila guardada (null = valores por defecto). */
  updatedAt: isoDateTimeSchema.nullable(),
  /** Búsquedas de la inmobiliaria en las últimas 24 h. */
  usedToday: z.number().int(),
  /** ¿El buscador propio está configurado en este servidor? false = «sin servicio». */
  service: z.boolean(),
})
export type CopilotWebState = z.infer<typeof copilotWebStateSchema>
