import {
  COPILOT_ASSISTANT_AREAS,
  COPILOT_SETTINGS_AREAS,
  COPILOT_SETTINGS_PANEL_ONLY,
  COPILOT_SETTINGS_PERMISSIONS,
  COPILOT_SETTINGS_READ_PERMISSIONS,
  type CopilotSettingsArea,
  isCopilotSettingsArea,
} from '@inmobiliaria/contracts'
import { errors } from '../../../lib/errors'
import { areaLabel, areasHint, pickArea, SETTINGS_AREAS } from './settings-areas'
import { panelUrl } from './settings-base'
import type { ActionCtx, ActionDef, Prepared, QueryDef, QueryResult } from './types'
import { refuse } from './types'

/*
 * CONFIGURACIÓN POR WHATSAPP (regla C9, COPILOTO.md §4.3): consultar (`show_settings`, sin
 * SÍ) y cambiar (`update_settings` = negocio, `update_assistant` = Empleado IA) con resumen
 * antes → después, SÍ de la misma persona y el permiso del panel de ESA pantalla (rol real del
 * usuario vinculado: hoy solo el administrador). Lo que no tiene sentido por chat (claves, API keys,
 * facturación, usuarios, borrar datos) se rechaza con el enlace del panel.
 */

const BUSINESS = COPILOT_SETTINGS_AREAS.filter((a) => !COPILOT_ASSISTANT_AREAS.includes(a))

const NO_PERMISSION =
  'Tu usuario del equipo no tiene permiso para esa configuración en la plataforma, así que tampoco por aquí: no hice nada.'

const panelOnly = (ctx: ActionCtx) =>
  `Eso no se cambia por WhatsApp (${COPILOT_SETTINGS_PANEL_ONLY}): hazlo en la plataforma, ${panelUrl(ctx, '/settings')}`

/** Opciones numeradas «¿cuál horario?» (la respuesta con el número vuelve con `area`). */
function askArea(
  action: string,
  params: Record<string, unknown>,
  options: CopilotSettingsArea[],
): Prepared {
  return {
    ok: false,
    code: 'validation',
    reply: [
      '¿Cuál horario?',
      ...options.map((a, i) => `${i + 1}) ${areaLabel(a)}`),
      'Respóndeme con el número.',
    ].join('\n'),
    choice: {
      action,
      params,
      options: options.map((a) => ({ id: a, label: areaLabel(a) })),
      // La elección vuelve en `area_id` (como `property_id`: solo lo pone el servidor; el de la IA
      // se descarta) y ya no se vuelve a preguntar.
      param: 'area_id',
    },
  }
}

/** `changes` de la IA (o los demás parámetros, si los mandó sueltos). */
function changesOf(params: Record<string, unknown>): Record<string, unknown> {
  const c = params.changes
  if (c && typeof c === 'object' && !Array.isArray(c)) return c as Record<string, unknown>
  return Object.fromEntries(Object.entries(params).filter(([k]) => k !== 'area' && k !== 'area_id'))
}

async function prepareArea(
  ctx: ActionCtx,
  action: string,
  params: Record<string, unknown>,
): Promise<Prepared> {
  const chosen = String(params.area_id ?? '')
  const pick = isCopilotSettingsArea(chosen)
    ? ({ kind: 'area', area: chosen } as const)
    : pickArea(params.area, ctx.said)
  if (pick.kind === 'panel_only') return refuse(panelOnly(ctx), 'not_supported')
  if (pick.kind === 'unknown') {
    return refuse(
      `¿Qué configuración? Por aquí puedo cambiar:\n${COPILOT_SETTINGS_AREAS.map((a) => `• ${areaLabel(a)}`).join('\n')}\nLo demás, en la plataforma: ${panelUrl(ctx, '/settings')}`,
    )
  }
  if (pick.kind === 'ambiguous') return askArea(action, params, pick.options)
  const area = pick.area
  if (!ctx.scope.can(COPILOT_SETTINGS_PERMISSIONS[area])) return refuse(NO_PERMISSION, 'permission')
  const r = await SETTINGS_AREAS[area].prepare(ctx, changesOf(params))
  if (!r.ok) return { ok: false, reply: r.reply, code: r.code, noChange: r.noChange }
  return {
    ok: true,
    op: {
      // El tipo lo decide el ÁREA (y con él el permiso que se vuelve a verificar al confirmar).
      kind: COPILOT_ASSISTANT_AREAS.includes(area) ? 'update_assistant' : 'update_settings',
      payload: { ...r.payload, area },
      summary: r.lines,
    },
  }
}

async function executeArea(ctx: ActionCtx, payload: Record<string, unknown>): Promise<string> {
  const area = String(payload.area ?? '')
  if (!isCopilotSettingsArea(area)) throw errors.validation('Configuración desconocida')
  // Paridad: el permiso de ESA pantalla del panel también al ejecutar.
  if (!ctx.scope.can(COPILOT_SETTINGS_PERMISSIONS[area])) throw errors.forbidden(NO_PERMISSION)
  return SETTINGS_AREAS[area].apply(ctx, payload)
}

const PARAMS = '{"area": "<clave del área>", "changes": {"<clave>": <valor>}}'

export const updateSettings: ActionDef = {
  kind: 'update_settings',
  needsUser: true,
  description: `Cambiar la configuración del NEGOCIO (como en Configuración del panel). Áreas y claves de changes: ${areasHint(BUSINESS)}. Si dice «horario» sin decir cuál, pon area "hours" (el sistema pregunta).`,
  params: PARAMS,
  prepare: (ctx, params) => prepareArea(ctx, 'update_settings', params),
  execute: executeArea,
}

export const updateAssistant: ActionDef = {
  kind: 'update_assistant',
  needsUser: true,
  description: `Cambiar la configuración del EMPLEADO IA (la que usa con los clientes; al confirmar se PUBLICA una versión nueva). Áreas y claves de changes: ${areasHint(COPILOT_ASSISTANT_AREAS)}. Los textos (guías y saludos) van completos, tal como los dictó la persona.`,
  params: PARAMS,
  prepare: (ctx, params) => prepareArea(ctx, 'update_assistant', params),
  execute: executeArea,
}

export const showSettingsQuery: QueryDef = {
  kind: 'show_settings',
  level: 'query',
  description: `Cómo está una configuración del negocio o del Empleado IA («¿a qué hora abrimos?», «¿cómo está el tono?», «¿quién recibe los avisos?»). area = una de: ${COPILOT_SETTINGS_AREAS.join(', ')}; sin area, la lista de lo que se puede configurar por aquí.`,
  params: '{"area": "tone"}',
  async run(ctx, params): Promise<QueryResult> {
    const visible = COPILOT_SETTINGS_AREAS.filter((a) =>
      ctx.scope.can(COPILOT_SETTINGS_READ_PERMISSIONS[a]),
    )
    const pick = pickArea(params.area, undefined)
    if (pick.kind !== 'area') {
      const list = visible.map((a) => `• ${areaLabel(a)}`).join('\n')
      return {
        ok: true,
        text: `Por aquí te muestro y (con tu SÍ) cambio:\n${list || '(ninguna con tu rol)'}\n\nLo demás (${COPILOT_SETTINGS_PANEL_ONLY}), en la plataforma: ${panelUrl(ctx, '/settings')}`,
        log: '(Le mostré qué configuraciones se pueden ver y cambiar por aquí.)',
      }
    }
    if (!visible.includes(pick.area)) {
      return { ok: false, reply: NO_PERMISSION.replace(': no hice nada.', '.'), code: 'permission' }
    }
    const lines = await SETTINGS_AREAS[pick.area].show(ctx)
    return {
      ok: true,
      text: lines.join('\n'),
      log: `(Le mostré la configuración «${areaLabel(pick.area)}».)`,
    }
  },
}
