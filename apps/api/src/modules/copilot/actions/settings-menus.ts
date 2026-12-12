import {
  type AssistantMenusConfig,
  assistantMenusConfigSchema,
  MENU_INTRO_MAX,
  MENU_QR_CLOSING_MAX,
} from '@inmobiliaria/contracts'
import { getMenusState, putMenusConfig } from '../../messaging/menus/config'
import {
  type AreaResult,
  assertUnchanged,
  currentLines,
  fail,
  flatChanges,
  type SettingsArea,
} from './settings-base'
import type { FieldSpec } from './settings-fields'
import { zodText } from './settings-fields'

/*
 * MENÚS DE OPCIONES del Empleado IA (Empleado IA › Menús) por WhatsApp: usarlos o no,
 * encender/apagar cada menú, su introducción y la frase final del menú numerado. Mismo permiso
 * (`assistant:configure`), mismo esquema (`assistantMenusConfigSchema`, límites de Meta) y mismo
 * servicio (`putMenusConfig`, auditado). Como en el panel, se aplica al momento (no va al borrador).
 * Las opciones de cada menú (acciones y su orden) se editan en el panel.
 */

const MENUS = {
  after_property: 'después de mostrar un inmueble',
  after_listing: 'al listar inmuebles',
  offer_slots: 'al ofrecer horarios',
  closing: 'al cerrar la conversación',
} as const
type MenuKey = keyof typeof MENUS

const FIELDS: Record<string, FieldSpec> = {
  enabled: { type: 'bool', label: 'Usar menús de opciones', on: 'Sí', off: 'No' },
  ...Object.fromEntries(
    Object.entries(MENUS).flatMap(([k, name]) => [
      [k, { type: 'bool', label: `Menú ${name}`, on: 'Encendido', off: 'Apagado' }],
      [`${k}_intro`, { type: 'text', label: `Introducción del menú ${name}`, max: MENU_INTRO_MAX }],
    ]),
  ),
  qr_closing: {
    type: 'text',
    label: 'Frase final del menú numerado',
    max: MENU_QR_CLOSING_MAX,
  },
}

/** La configuración en claves planas (lo que ve y cambia la persona). */
function flat(cfg: AssistantMenusConfig): Record<string, unknown> {
  const out: Record<string, unknown> = { enabled: cfg.enabled, qr_closing: cfg.qr.closing }
  for (const k of Object.keys(MENUS) as MenuKey[]) {
    out[k] = cfg.menus[k].enabled
    out[`${k}_intro`] = cfg.menus[k].intro
  }
  return out
}

function merged(cfg: AssistantMenusConfig, patch: Record<string, unknown>): AssistantMenusConfig {
  const next: AssistantMenusConfig = structuredClone(cfg)
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'enabled') next.enabled = Boolean(v)
    else if (k === 'qr_closing') next.qr.closing = String(v)
    else if (k.endsWith('_intro')) next.menus[k.slice(0, -6) as MenuKey].intro = String(v)
    else next.menus[k as MenuKey].enabled = Boolean(v)
  }
  return next
}

export const menusArea: SettingsArea = {
  key: 'menus',
  hint: Object.keys(FIELDS).join(', '),
  async show(ctx) {
    const { config } = await getMenusState(ctx.scope)
    return ['⚙️ *Menús de opciones*', ...currentLines(FIELDS, flat(config))]
  },
  async prepare(ctx, changes): Promise<AreaResult> {
    const { config } = await getMenusState(ctx.scope)
    const r = flatChanges(FIELDS, flat(config), changes)
    if (!r.ok) return r.result
    const parsed = assistantMenusConfigSchema.safeParse(merged(config, r.value.patch))
    if (!parsed.success) return fail(`No puedo guardar eso:\n${zodText(parsed.error)}`)
    return {
      ok: true,
      payload: { area: 'menus', patch: r.value.patch, before: r.value.before },
      lines: ['⚙️ *Menús de opciones* (Empleado IA):', ...r.value.lines],
    }
  },
  async apply(ctx, payload) {
    const { config } = await getMenusState(ctx.scope)
    assertUnchanged(flat(config), payload.before as Record<string, unknown>)
    const next = assistantMenusConfigSchema.parse(
      merged(config, payload.patch as Record<string, unknown>),
    )
    await putMenusConfig(ctx.scope, next)
    return '✅ Menús de opciones guardados. Aplican desde el próximo mensaje de un cliente.'
  },
}
