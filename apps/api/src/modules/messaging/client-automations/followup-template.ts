import {
  COLD_FOLLOWUP_OPTION_IDS,
  COLD_FOLLOWUP_OPTIONS,
  type META_TEMPLATE_STATUSES,
  type MessageMenu,
} from '@inmobiliaria/contracts'
import {
  FOLLOWUP_TEMPLATE_NAME,
  type MetaTemplateName,
  renderTemplateBody,
  type TemplateMessage,
} from '../../../integrations/whatsapp'
import type { ResolvedChannel } from '../../whatsapp/channels'

/*
 * Plantilla de Meta del SEGUIMIENTO EN FRÍO (`seguimiento_cliente`, MARKETING). Por la API
 * oficial, fuera de la ventana de 24 h, solo se puede escribir primero con una plantilla
 * APROBADA: su estado sale de `whatsapp_channels.templates_state` (lo llenan «Crear las que
 * faltan», «Actualizar» y el webhook de Meta; CANALES-Y-BANDEJA.md §4.3). Sin estado conocido o
 * con otro estado (en revisión, rechazada, pausada, falta) NO se envía.
 *
 * Los botones «Sí, cuéntame» / «Ya no busco» llevan como payload los ids del menú y el
 * mensaje queda en la Bandeja con ese menú: la respuesta se resuelve como cualquier elección
 * (`menus/resolve.ts`) y «Ya no busco» da de baja al cliente (`followup-reply.ts`).
 */

export type TemplateStatus = (typeof META_TEMPLATE_STATUSES)[number]

/** Vigencia de los botones de la plantilla (después, su texto se trata como texto normal). */
const MENU_DAYS = 7

/** Estado de una plantilla en la vía de Meta (`missing` si nunca se creó o no se sabe). */
export function metaTemplateStatus(
  channel: ResolvedChannel,
  name: MetaTemplateName,
): TemplateStatus {
  const state = channel.row.templatesState as {
    remote?: Record<string, { status?: TemplateStatus }>
  } | null
  return state?.remote?.[name]?.status ?? 'missing'
}

const first = (s: string | null | undefined) => s?.trim().split(/\s+/)[0] ?? ''

export interface FollowupTemplateInput {
  /** Nombre del cliente que el asistente puede usar (`assistantName`), o null. */
  clientName: string | null
  /** Nombre del Empleado IA (Bienvenida › nombre), o null. */
  assistantName: string | null
  tenantName: string
  now: Date
}

/** Mensaje de plantilla, el texto que ve el cliente y el menú de sus botones. */
export function followupTemplate(i: FollowupTemplateInput): {
  message: TemplateMessage
  text: string
  menu: MessageMenu
} {
  const params = [
    first(i.clientName) || 'de nuevo',
    i.assistantName?.trim() || 'el asistente virtual',
    i.tenantName.trim() || 'la inmobiliaria',
  ]
  const text = renderTemplateBody(FOLLOWUP_TEMPLATE_NAME, params)
  const options = [
    { id: COLD_FOLLOWUP_OPTION_IDS.yes, title: COLD_FOLLOWUP_OPTIONS.yes },
    { id: COLD_FOLLOWUP_OPTION_IDS.stop, title: COLD_FOLLOWUP_OPTIONS.stop },
  ]
  return {
    message: {
      name: FOLLOWUP_TEMPLATE_NAME,
      params,
      buttons: options.map((o) => ({ title: o.title, payload: o.id })),
      fallbackText: text,
    },
    text,
    menu: {
      kind: 'buttons',
      options,
      source: 'cold_followup',
      expiresAt: new Date(i.now.getTime() + MENU_DAYS * 86_400_000).toISOString(),
    },
  }
}
