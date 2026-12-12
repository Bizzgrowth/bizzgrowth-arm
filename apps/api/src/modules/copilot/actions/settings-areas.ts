import {
  COPILOT_SETTINGS_AREA_LABELS,
  COPILOT_SETTINGS_AREAS,
  type CopilotSettingsArea,
  isCopilotSettingsArea,
} from '@inmobiliaria/contracts'
import { ASSISTANT_NODE_AREAS } from './settings-assistant'
import type { SettingsArea } from './settings-base'
import { fold } from './settings-fields'
import { menusArea } from './settings-menus'
import { alertsArea, confirmEmojisArea } from './settings-notify'
import { businessHoursArea, employeeArea, specialDateArea, staffTextsArea } from './settings-tenant'

/*
 * Registro de ÁREAS de configuración por WhatsApp y cómo se reconoce cuál pidió la persona.
 * Robustez (): «cambia el horario» es ambiguo (¿atención, agenda, fuera del horario,
 * un día especial?). Lo decide el SERVIDOR, no el modelo: si la persona dijo «horario» sin ninguna
 * palabra que lo distinga, se pregunta con opciones numeradas (como el apartamento, C10).
 */

export const SETTINGS_AREAS: Record<CopilotSettingsArea, SettingsArea> = Object.fromEntries(
  [
    employeeArea,
    businessHoursArea,
    specialDateArea,
    confirmEmojisArea,
    alertsArea,
    staffTextsArea,
    ...ASSISTANT_NODE_AREAS,
    menusArea,
  ].map((a) => [a.key, a]),
) as Record<CopilotSettingsArea, SettingsArea>

/** Áreas que comparten la palabra «horario». */
export const HOURS_AREAS: CopilotSettingsArea[] = [
  'business_hours',
  'scheduling',
  'after_hours',
  'special_date',
]

/** Palabras que distinguen cada área de horarios (texto ya sin tildes). */
const HOURS_HINTS: Record<string, RegExp> = {
  business_hours:
    /atencion|equipo|oficina|laboral|abre|abrimos|cierra a|cerramos a|trabaj|entrada|salida/,
  scheduling: /agenda|visita|cita|duraci|anticipaci|horizonte|margen/,
  after_hours: /fuera del? horario|noche|madrugada|festiv/,
  special_date:
    /\d{1,2} de [a-z]+|navidad|ano nuevo|feriado|dia especial|este (lunes|martes|miercoles|jueves|viernes|sabado|domingo)/,
}

/** Lo que nunca se cambia por chat (va con el enlace del panel). */
const PANEL_ONLY =
  /api.?key|clave|token|contrase|facturaci|suscripci|plan\b|pago|usuario|rol\b|conexi|canal|qr|integraci|webhook|borrar|eliminar|document|automatiz/

export type AreaPick =
  | { kind: 'area'; area: CopilotSettingsArea }
  | { kind: 'ambiguous'; options: CopilotSettingsArea[] }
  | { kind: 'panel_only' }
  | { kind: 'unknown' }

const ALIASES: Record<string, CopilotSettingsArea | 'hours'> = {
  hours: 'hours',
  horario: 'hours',
  horarios: 'hours',
  schedule: 'hours',
  working_hours: 'business_hours',
  bot_enabled: 'employee',
  assistant: 'employee',
  agenda: 'scheduling',
  style: 'tone',
  tono: 'tone',
  emojis: 'confirm_emojis',
  avisos: 'alerts',
  notifications: 'alerts',
  menu: 'menus',
  bienvenida: 'welcome',
  saludo: 'welcome',
  reply_wait: 'listen_window',
  ventana: 'listen_window',
}

/** Área pedida (clave o alias) y, si es de horarios, ¿la persona dijo cuál? */
export function pickArea(raw: unknown, said: string | undefined): AreaPick {
  const key = fold(String(raw ?? '')).replace(/\s+/g, '_')
  const alias = ALIASES[key]
  if (!key) return { kind: 'unknown' }
  if (alias === 'hours') return { kind: 'ambiguous', options: HOURS_AREAS }
  const area = alias ?? (isCopilotSettingsArea(key) ? key : null)
  if (!area) return PANEL_ONLY.test(key) ? { kind: 'panel_only' } : { kind: 'unknown' }
  // Red del servidor: «cambia el horario» sin decir cuál no se adivina.
  if (said !== undefined && HOURS_AREAS.includes(area)) {
    const t = fold(said)
    if (/horario/.test(t) && !HOURS_AREAS.some((a) => HOURS_HINTS[a]?.test(t))) {
      return { kind: 'ambiguous', options: HOURS_AREAS }
    }
  }
  return { kind: 'area', area }
}

export const areaLabel = (a: CopilotSettingsArea) => COPILOT_SETTINGS_AREA_LABELS[a]

/** Para la IA: cada área con sus claves de `changes`. */
export const areasHint = (areas: readonly CopilotSettingsArea[] = COPILOT_SETTINGS_AREAS) =>
  areas.map((a) => `${a} = ${areaLabel(a)} [${SETTINGS_AREAS[a].hint}]`).join('; ')
