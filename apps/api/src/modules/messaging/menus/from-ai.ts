import {
  type AssistantMenusConfig,
  MENU_ACTIONS,
  MENU_CASES,
  type MenuAction,
  type MenuCase,
  type MenuOption,
  menuActionId,
  menuPropertyId,
  type OptionsMessage,
  STATIC_MENU_CASES,
  type StaticMenuCase,
} from '@inmobiliaria/contracts'
import type { AgentMenusRuntime, AgentQuickReplies } from '../../../integrations/ai/client'
import { bodyWithIntro } from './dedupe'

/*
 * Del pedido de la IA de clientes (`quick_replies`) al menú que sale, con la configuración
 * de ESA inmobiliaria. La IA solo elige el CASO (y, en los dinámicos, los cupos o inmuebles que
 * de verdad mostró); los textos y las acciones de los casos fijos salen de la configuración. Lo
 * que no cuadra (caso apagado, acción fuera del catálogo, id con otra forma, inmueble que no
 * estaba en el listado) se descarta: nada de opciones inventadas.
 */

const isStatic = (c: MenuCase): c is StaticMenuCase =>
  (STATIC_MENU_CASES as readonly string[]).includes(c)

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SLOT = /^menu:slot:\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/

/** Lo que la IA necesita saber de los menús de la inmobiliaria (null = apagado). */
export function menusForAgent(cfg: AssistantMenusConfig): AgentMenusRuntime | null {
  if (!cfg.enabled) return null
  const m = cfg.menus
  const cases = {
    after_property: {
      enabled: m.after_property.enabled,
      options: m.after_property.options.map((o) => ({ action: o.action, title: o.title })),
    },
    closing: {
      enabled: m.closing.enabled,
      options: m.closing.options.map((o) => ({ action: o.action, title: o.title })),
    },
    after_listing: { enabled: m.after_listing.enabled, max_options: m.after_listing.max_options },
    offer_slots: { enabled: m.offer_slots.enabled, max_options: m.offer_slots.max_options },
  }
  return Object.values(cases).some((c) => c.enabled) ? { enabled: true, cases } : null
}

export interface MenuFromAi {
  case: MenuCase
  menu: OptionsMessage
  intro: string
}

/** Arma el menú del turno; null si no aplica (y nunca lanza). */
export function menuFromAi(
  cfg: AssistantMenusConfig,
  quick: AgentQuickReplies | null | undefined,
  ctx: { body: string; listedIds?: readonly string[] },
): MenuFromAi | null {
  if (!cfg.enabled || !quick) return null
  const which = quick.menu as MenuCase
  if (!(MENU_CASES as readonly string[]).includes(which)) return null
  const conf = cfg.menus[which]
  if (!conf.enabled) return null
  let options: MenuOption[]
  if (isStatic(which)) {
    const fixed = cfg.menus[which].options
    // La IA puede QUITAR lo que no aplica a este inmueble (sin video, sin más fotos), nunca agregar.
    const omit = new Set(
      (quick.omit ?? []).filter((a) => (MENU_ACTIONS as readonly string[]).includes(a)),
    )
    options = fixed
      .filter((o) => !omit.has(o.action as MenuAction))
      .map((o) => ({ id: menuActionId(o.action), title: o.title }))
  } else {
    const max = cfg.menus[which].max_options
    const listed = new Set(ctx.listedIds ?? [])
    options = (quick.options ?? [])
      .filter((o) => {
        if (typeof o.id !== 'string' || typeof o.title !== 'string' || !o.title.trim()) return false
        if (which === 'offer_slots') return SLOT.test(o.id)
        const id = o.id.slice(menuPropertyId('').length)
        return o.id.startsWith(menuPropertyId('')) && UUID.test(id) && listed.has(id)
      })
      .slice(0, max)
      .map((o) => ({
        id: o.id,
        title: o.title.trim().slice(0, 200),
        description: o.description?.trim().slice(0, 200) || null,
      }))
  }
  if (options.length === 0 || (options.length === 1 && !isStatic(which))) return null
  return {
    case: which,
    intro: conf.intro,
    menu: {
      // (P9): sin la introducción si el texto ya cierra con su pregunta.
      body: bodyWithIntro(ctx.body, conf.intro),
      options,
      // Horarios: siempre lista si son más de 3; con 2–3, botones.
    },
  }
}
