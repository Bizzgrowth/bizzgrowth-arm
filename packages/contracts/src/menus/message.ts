import { z } from 'zod'
import { isoDateTimeSchema } from '../common'

/*
 * Lo que la Bandeja ve de un menú (aditivo en `messageSchema`, `richMessageFields`):
 *  - `menu`: el mensaje del Empleado IA SALIÓ con opciones (botones o lista por la API oficial,
 *    menú numerado por QR); la burbuja las muestra como chips.
 *  - `choice`: el mensaje del cliente es la ELECCIÓN de una opción («Eligió: Ver fotos»), por
 *    botón/lista (Meta) o por número, emoji o texto (QR).
 */

export const MESSAGE_MENU_KINDS = ['buttons', 'list', 'numbered'] as const
export type MessageMenuKind = (typeof MESSAGE_MENU_KINDS)[number]

export const messageMenuOptionSchema = z.object({
  id: z.string().max(256),
  title: z.string().max(200),
  description: z.string().max(200).nullable().optional(),
})

export const messageMenuSchema = z.object({
  /** Cómo salió: botones / lista (API oficial) o texto numerado (QR o vía sin botones). */
  kind: z.enum(MESSAGE_MENU_KINDS),
  options: z.array(messageMenuOptionSchema).max(10),
  header: z.string().nullable().optional(),
  footer: z.string().nullable().optional(),
  /** Botón que abre la lista (API oficial). */
  button: z.string().nullable().optional(),
  /** Caso del menú (`after_property`…) o quién lo pidió (`copilot`…). */
  source: z.string().max(40).nullable().optional(),
  /** Hasta cuándo una respuesta del cliente se interpreta contra este menú. */
  expiresAt: isoDateTimeSchema.nullable().optional(),
  /**
   * Auditoría 2 (H-MENU-DATO): la respuesta que acompaña al menú hizo una PREGUNTA propia («¿cuántas
   * habitaciones?»). Entonces un número suelto del cliente es su respuesta, no una opción (salvo
   * que cite el menú).
   */
  pendingQuestion: z.boolean().optional(),
})
export type MessageMenu = z.infer<typeof messageMenuSchema>

/** Cómo eligió: botón o fila (API oficial), número, emoji numérico o el texto de la opción. */
export const MENU_CHOICE_VIAS = ['button', 'number', 'emoji', 'text'] as const
export type MenuChoiceVia = (typeof MENU_CHOICE_VIAS)[number]

export const messageChoiceSchema = z.object({
  optionId: z.string().max(256),
  title: z.string().max(200),
  via: z.enum(MENU_CHOICE_VIAS),
  /** Id (CRM) del mensaje con el menú, si se conoce. */
  menuMessageId: z.string().uuid().nullable().optional(),
  /** Lo que escribió el cliente (por QR: «2», «la 2»…). */
  raw: z.string().max(200).nullable().optional(),
})
export type MessageChoice = z.infer<typeof messageChoiceSchema>
