import type { MenuOfficialFormat, MenuQrFormat } from './config'
import {
  clip,
  META_INTERACTIVE_LIMITS as L,
  MENU_MAX_OPTIONS,
  menuKindFor,
  visibleLength,
} from './limits'

/*
 * «Mensaje con opciones» independiente del proveedor y cómo se ve en cada vía. Lo usan la
 * API (envío) y el panel (vista previa en vivo): la vista previa es EXACTAMENTE lo que sale.
 *  - Meta Cloud API → botones de respuesta (≤ 3) o lista (4–10) con los límites de `limits.ts`
 *    (un título que no cabe se recorta con «…» y conserva su id).
 *  - QR (Evolution) y cualquier vía sin botones → texto con MENÚ NUMERADO según el formato de la
 *    inmobiliaria. Por QR NO se usan sendButtons/sendList/sendPoll: WhatsApp no los muestra por
 *    conexiones no oficiales (verificado en producción) y las encuestas no se quieren.
 */

export interface MenuOption {
  /** Id estable (vuelve en el webhook de Meta; ver `catalog.ts`, prefijo `menu:`). */
  id: string
  title: string
  description?: string | null
}

export interface OptionsMessage {
  body: string
  options: MenuOption[]
  /** Sin valor: ≤ 3 opciones = botones, 4–10 = lista. `list` fuerza la lista (p. ej. 2 cupos). */
  kind?: 'buttons' | 'list'
  header?: string | null
  footer?: string | null
  /** Texto del botón que abre la lista (Meta). */
  button?: string | null
}

const KEYCAPS = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣', '🔟'] as const

export function optionMarker(index: number, numbering: MenuQrFormat['numbering']): string {
  if (numbering === 'emoji') return KEYCAPS[index] ?? `${index + 1}.`
  return `${index + 1}.`
}

/** Opciones utilizables: con título, sin ids repetidos, hasta 10. */
export function usableOptions(options: MenuOption[]): MenuOption[] {
  const seen = new Set<string>()
  const out: MenuOption[] = []
  for (const o of options) {
    const title = o.title.trim()
    if (!title || !o.id || seen.has(o.id)) continue
    seen.add(o.id)
    out.push({ ...o, title })
    if (out.length === MENU_MAX_OPTIONS) break
  }
  return out
}

/** Las líneas del menú numerado («1️⃣ Agendar visita»), sin el cuerpo. */
export function numberedMenuLines(options: MenuOption[], qr: MenuQrFormat): string {
  const items = usableOptions(options).map((o, i) => {
    const desc = o.description?.trim()
    return `${optionMarker(i, qr.numbering)} ${o.title}${desc && qr.layout === 'list' ? ` — ${desc}` : ''}`
  })
  const menu = qr.layout === 'inline' ? items.join(qr.separator || ' · ') : items.join('\n')
  const closing = qr.closing.trim()
  return closing ? `${menu}\n\n_${closing}_` : menu
}

/** El texto completo que sale por QR: cuerpo + menú numerado + frase final. */
export function numberedMenuText(msg: OptionsMessage, qr: MenuQrFormat): string {
  const body = msg.body.trim()
  const menu = numberedMenuLines(msg.options, qr)
  return body ? `${body}\n\n${menu}` : menu
}

/** Mensaje interactivo de la Cloud API (`interactive`), ya dentro de los límites. */
export type MetaInteractive =
  | {
      type: 'button'
      header?: { type: 'text'; text: string }
      body: { text: string }
      footer?: { text: string }
      action: { buttons: { type: 'reply'; reply: { id: string; title: string } }[] }
    }
  | {
      type: 'list'
      header?: { type: 'text'; text: string }
      body: { text: string }
      footer?: { text: string }
      action: {
        button: string
        sections: {
          title: string
          rows: { id: string; title: string; description?: string }[]
        }[]
      }
    }

/** Títulos recortados al límite y únicos (Meta rechaza dos botones con el mismo texto). */
function uniqueTitles(options: MenuOption[], max: number): string[] {
  const used = new Set<string>()
  return options.map((o, i) => {
    let title = clip(o.title, max)
    if (used.has(title.toLocaleLowerCase('es'))) {
      const suffix = ` ${i + 1}`
      title = `${clip(o.title, max - suffix.length)}${suffix}`
    }
    used.add(title.toLocaleLowerCase('es'))
    return title
  })
}

/** ¿El cuerpo cabe en el mensaje interactivo de su tipo? (si no, se envía antes como texto). */
export function metaBodyFits(body: string, count: number, kind?: OptionsMessage['kind']): boolean {
  const k = kind ?? menuKindFor(count)
  return visibleLength(body.trim()) <= (k === 'buttons' ? L.buttons.body : L.list.body)
}

/** Arma el `interactive` de Meta: ≤ 3 botones o lista de hasta 10 filas, con los recortes. */
export function metaInteractive(
  msg: OptionsMessage,
  fallbackButton = 'Ver opciones',
): MetaInteractive {
  const options = usableOptions(msg.options)
  const kind = options.length > L.buttons.max ? 'list' : (msg.kind ?? menuKindFor(options.length))
  const header = msg.header?.trim()
    ? { type: 'text' as const, text: clip(msg.header, L.header) }
    : null
  const footer = msg.footer?.trim() ? { text: clip(msg.footer, L.footer) } : null
  const common = {
    ...(header ? { header } : {}),
    ...(footer ? { footer } : {}),
  }
  if (kind === 'buttons') {
    const titles = uniqueTitles(options, L.buttons.title)
    return {
      type: 'button',
      ...common,
      body: { text: clip(msg.body, L.buttons.body) },
      action: {
        buttons: options.map((o, i) => ({
          type: 'reply',
          reply: { id: o.id.slice(0, L.buttons.id), title: titles[i] ?? o.title },
        })),
      },
    }
  }
  const titles = uniqueTitles(options, L.list.title)
  const button = clip(msg.button?.trim() || fallbackButton, L.list.button)
  return {
    type: 'list',
    ...common,
    body: { text: clip(msg.body, L.list.body) },
    action: {
      button,
      sections: [
        {
          title: clip(msg.header?.trim() || button, L.list.section),
          rows: options.map((o, i) => ({
            id: o.id.slice(0, L.list.id),
            title: titles[i] ?? o.title,
            ...(o.description?.trim()
              ? { description: clip(o.description, L.list.description) }
              : {}),
          })),
        },
      ],
    },
  }
}

/** Encabezado, pie y botón de la API oficial aplicados a un mensaje (solo lo que no traiga). */
export function withOfficialFormat(
  msg: OptionsMessage,
  official: MenuOfficialFormat,
): OptionsMessage {
  return {
    ...msg,
    header: msg.header ?? (official.header || null),
    footer: msg.footer ?? (official.footer || null),
    button: msg.button ?? official.list_button,
  }
}
