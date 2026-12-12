import { z } from 'zod'
import { isoDateTimeSchema } from '../common'
import { MENU_ACTION_META, MENU_ACTIONS, type MenuAction, type StaticMenuCase } from './catalog'
import {
  META_INTERACTIVE_LIMITS as L,
  MENU_MAX_OPTIONS,
  menuKindFor,
  optionTitleMax,
  visibleLength,
} from './limits'

/*
 * «Mensajes con opciones» de cada inmobiliaria (Empleado IA › Menús):
 *   GET /v1/assistant/menus  → AssistantMenusState
 *   PUT /v1/assistant/menus  AssistantMenusConfig → AssistantMenusState
 * Los valores por defecto viven aquí; cada inmobiliaria los ve y los edita en el panel
 * (`assistant:configure`, auditado). Se aplican en el siguiente mensaje (no van al borrador del
 * flujo). Los límites son los de Meta (`limits.ts`): lo que no cabe en un botón o en una fila de
 * lista es un error del formulario, no un recorte silencioso.
 */

/** Largo en caracteres VISIBLES (un emoji = 1), como lo cuenta WhatsApp. */
const visible = (max: number, label: string) =>
  z
    .string()
    .trim()
    .refine((s) => visibleLength(s) <= max, `${label}: máximo ${max} caracteres`)

export const MENU_INTRO_MAX = 200
export const MENU_QR_CLOSING_MAX = 120
export const MENU_SEPARATOR_MAX = 5

export const menuOptionConfigSchema = z.object({
  action: z.enum(MENU_ACTIONS),
  /** Texto del botón o de la fila (sin el número). */
  title: visible(L.list.title, 'Texto de la opción').pipe(
    z.string().min(1, 'Escribe el texto de la opción'),
  ),
})
export type MenuOptionConfig = z.infer<typeof menuOptionConfigSchema>

const defaultOptions = (actions: MenuAction[]): MenuOptionConfig[] =>
  actions.map((action) => ({ action, title: MENU_ACTION_META[action].title }))

const intro = (fallback: string) =>
  visible(MENU_INTRO_MAX, 'Introducción')
    .pipe(z.string().min(1, 'Escribe la introducción'))
    .default(fallback)

/** Menú de opciones fijas: la inmobiliaria elige acciones, orden y texto. */
const staticMenuSchema = (actions: MenuAction[], enabled: boolean, introText: string) =>
  z
    .object({
      enabled: z.boolean().default(enabled),
      intro: intro(introText),
      options: z
        .array(menuOptionConfigSchema)
        .min(1, 'Deja al menos una opción')
        .max(MENU_MAX_OPTIONS, `Máximo ${MENU_MAX_OPTIONS} opciones (límite de WhatsApp)`)
        .default(defaultOptions(actions)),
    })
    .superRefine((menu, ctx) => {
      const max = optionTitleMax(menu.options.length)
      const where =
        menuKindFor(menu.options.length) === 'buttons' ? 'un botón' : 'una fila de lista'
      menu.options.forEach((o, i) => {
        if (visibleLength(o.title) > max) {
          ctx.addIssue({
            code: 'custom',
            path: ['options', i, 'title'],
            message: `Con ${menu.options.length} opciones cada una es ${where}: máximo ${max} caracteres`,
          })
        }
      })
      const seen = new Set<string>()
      menu.options.forEach((o, i) => {
        if (seen.has(o.action)) {
          ctx.addIssue({
            code: 'custom',
            path: ['options', i, 'action'],
            message: 'Esa acción ya está en el menú',
          })
        }
        seen.add(o.action)
      })
      const titles = menu.options.map((o) => o.title.toLocaleLowerCase('es'))
      titles.forEach((t, i) => {
        if (titles.indexOf(t) !== i) {
          ctx.addIssue({
            code: 'custom',
            path: ['options', i, 'title'],
            message: 'Dos opciones no pueden tener el mismo texto (WhatsApp lo exige)',
          })
        }
      })
    })

/** Menú armado por la conversación (inmuebles listados, cupos libres): solo cuántos y el texto. */
const dynamicMenuSchema = (enabled: boolean, introText: string, max: number) =>
  z.object({
    enabled: z.boolean().default(enabled),
    intro: intro(introText),
    max_options: z
      .number()
      .int('Debe ser un número entero')
      .min(2, 'Mínimo 2 opciones')
      .max(MENU_MAX_OPTIONS, `Máximo ${MENU_MAX_OPTIONS} opciones (límite de WhatsApp)`)
      .default(max),
  })

export const MENU_QR_NUMBERING = ['emoji', 'number'] as const
export type MenuQrNumbering = (typeof MENU_QR_NUMBERING)[number]
export const MENU_QR_LAYOUTS = ['list', 'inline'] as const
export type MenuQrLayout = (typeof MENU_QR_LAYOUTS)[number]

/** Formato del menú numerado por QR (y por cualquier vía sin botones). */
export const menuQrFormatSchema = z.object({
  /** `emoji` = «1️⃣ Agendar visita» · `number` = «1. Agendar visita». */
  numbering: z.enum(MENU_QR_NUMBERING).default('emoji'),
  /** `list` = una opción por línea · `inline` = todas en una línea con el separador. */
  layout: z.enum(MENU_QR_LAYOUTS).default('list'),
  separator: z
    .string()
    .max(MENU_SEPARATOR_MAX, `Separador: máximo ${MENU_SEPARATOR_MAX} caracteres`)
    .default(' · '),
  /** Frase final (vacía = sin frase). */
  closing: visible(MENU_QR_CLOSING_MAX, 'Frase final').default(
    'Responde con el número o escríbelo.',
  ),
})
export type MenuQrFormat = z.infer<typeof menuQrFormatSchema>

/** Lo propio de la API oficial (Meta): encabezado y pie opcionales y el botón de la lista. */
export const menuOfficialFormatSchema = z.object({
  header: visible(L.header, 'Encabezado').default(''),
  footer: visible(L.footer, 'Pie').default(''),
  list_button: visible(L.list.button, 'Botón de la lista')
    .pipe(z.string().min(1, 'Escribe el texto del botón'))
    .default('Ver opciones'),
})
export type MenuOfficialFormat = z.infer<typeof menuOfficialFormatSchema>

export const assistantMenusConfigSchema = z.object({
  /** «Usar menús de opciones» (apagado = el Empleado IA responde solo con texto). */
  enabled: z.boolean().default(true),
  /** Minutos que un menú enviado sigue sirviendo para interpretar «2» o «Ver fotos». */
  expires_minutes: z
    .number()
    .int('Debe ser un número entero')
    .min(10, 'Mínimo 10 minutos')
    .max(10080, 'Máximo 7 días')
    .default(1440),
  menus: z
    .object({
      after_property: staticMenuSchema(
        ['schedule_visit', 'more_photos', 'talk_to_advisor'],
        true,
        '¿Qué te gustaría hacer?',
      ).prefault({}),
      after_listing: dynamicMenuSchema(true, '¿Cuál te interesa?', 10).prefault({}),
      offer_slots: dynamicMenuSchema(true, '¿Qué horario te sirve?', 3).prefault({}),
      closing: staticMenuSchema(
        ['other_properties', 'schedule_visit', 'talk_to_advisor'],
        false,
        '¿Te ayudo con algo más?',
      ).prefault({}),
    })
    .prefault({}),
  qr: menuQrFormatSchema.prefault({}),
  official: menuOfficialFormatSchema.prefault({}),
})
export type AssistantMenusConfig = z.output<typeof assistantMenusConfigSchema>
export type AssistantMenusConfigInput = z.input<typeof assistantMenusConfigSchema>
export type StaticMenuConfig = AssistantMenusConfig['menus'][StaticMenuCase]

export const defaultAssistantMenusConfig = (): AssistantMenusConfig =>
  assistantMenusConfigSchema.parse({})

/** Bloques que se restauran por separado («Restaurar valores por defecto» de cada bloque). */
export const MENU_CONFIG_BLOCKS = [
  'after_property',
  'after_listing',
  'offer_slots',
  'closing',
  'qr',
  'official',
] as const
export type MenuConfigBlock = (typeof MENU_CONFIG_BLOCKS)[number]

/** La configuración con UN bloque en sus valores por defecto. */
export function restoreMenuBlock(
  cfg: AssistantMenusConfig,
  block: MenuConfigBlock,
): AssistantMenusConfig {
  const d = defaultAssistantMenusConfig()
  if (block === 'qr' || block === 'official') return { ...cfg, [block]: d[block] }
  return { ...cfg, menus: { ...cfg.menus, [block]: d.menus[block] } }
}

export const assistantMenusStateSchema = z.object({
  config: assistantMenusConfigSchema,
  /** null = la inmobiliaria nunca lo cambió (valores por defecto). */
  updatedAt: isoDateTimeSchema.nullable(),
})
export type AssistantMenusState = z.infer<typeof assistantMenusStateSchema>
