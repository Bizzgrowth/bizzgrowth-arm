/*
 * Límites REALES de los mensajes interactivos de la API oficial de WhatsApp (Meta Cloud
 * API). Verificados en la documentación oficial:
 *  - Botones de respuesta:
 *    developers.facebook.com/documentation/business-messaging/whatsapp/messages/interactive-reply-buttons-messages
 *    «up to three» botones; título «Maximum 20 characters» (único entre los botones); id
 *    «Maximum 256 characters»; cuerpo «Maximum 1024 characters»; pie «Maximum 60 characters».
 *    El encabezado de texto no trae límite propio en esa página: se usa el de las listas (60).
 *  - Listas:
 *    developers.facebook.com/documentation/business-messaging/whatsapp/messages/interactive-list-messages
 *    «up to 10 rows for all sections combined»; título de fila «Maximum 24 characters»;
 *    descripción «Maximum 72 characters»; id de fila «Maximum 200 characters»; título de sección
 *    24; botón que abre la lista (`action.button`) «Maximum 20 characters»; cuerpo «Maximum 4096
 *    characters»; encabezado y pie «Maximum 60 characters».
 *  - Respuesta del cliente (webhook `messages`): `type: interactive` con
 *    `interactive.button_reply {id, title}` o `interactive.list_reply {id, title, description}` y
 *    `context {from, id}` = el `wamid` del mensaje con el menú.
 */
export const META_INTERACTIVE_LIMITS = {
  buttons: { max: 3, title: 20, id: 256, body: 1024 },
  list: { rows: 10, title: 24, description: 72, id: 200, body: 4096, button: 20, section: 24 },
  header: 60,
  footer: 60,
} as const

/** Opciones como máximo en cualquier menú (el tope de filas de una lista de Meta). */
export const MENU_MAX_OPTIONS = META_INTERACTIVE_LIMITS.list.rows

/** Hasta 3 opciones = botones; de 4 a 10 = lista (Meta). */
export const menuKindFor = (count: number): 'buttons' | 'list' =>
  count <= META_INTERACTIVE_LIMITS.buttons.max ? 'buttons' : 'list'

/** Largo máximo del título de una opción según cuántas opciones lleva el menú. */
export const optionTitleMax = (count: number): number =>
  menuKindFor(count) === 'buttons'
    ? META_INTERACTIVE_LIMITS.buttons.title
    : META_INTERACTIVE_LIMITS.list.title

/** Recorta a `max` caracteres (contando emojis como uno) con «…» si sobra. */
export function clip(text: string, max: number): string {
  const chars = [...text.trim()]
  if (chars.length <= max) return chars.join('')
  return `${chars
    .slice(0, Math.max(1, max - 1))
    .join('')
    .trimEnd()}…`
}

/** Largo visible (los emojis cuentan como un carácter, como en WhatsApp). */
export const visibleLength = (text: string): number => [...text].length
