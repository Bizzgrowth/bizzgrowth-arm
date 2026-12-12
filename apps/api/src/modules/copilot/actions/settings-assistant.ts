import {
  ASSISTANT_FIELD_LABELS,
  type AssistantConfig,
  type AssistantNodeId,
  type AssistantState,
  assistantConfigSchema,
  type CopilotSettingsArea,
} from '@inmobiliaria/contracts'
import { errors } from '../../../lib/errors'
import { getPublishedAssistantConfig } from '../../assistant/runtime'
import { discardDraft, getState, patchDraftNode } from '../../assistant/service'
import { publish } from '../../assistant/versions'
import {
  type AreaResult,
  assertUnchanged,
  currentLines,
  fail,
  flatChanges,
  panelUrl,
  type SettingsArea,
} from './settings-base'
import { type FieldSpec, zodText } from './settings-fields'
import type { ActionCtx } from './types'

/*
 * CONFIGURACIÓN DEL EMPLEADO IA por WhatsApp (nodos del asistente configurable). Paridad con
 * Empleado IA (`assistant:configure`): mismos esquemas (`assistantConfigSchema`, reglas entre nodos
 * incluidas) y mismo servicio. El panel guarda un BORRADOR y luego PUBLICA; por WhatsApp el SÍ
 * hace las dos cosas (`patchDraftNode` + `publish`, nota «Desde WhatsApp por <persona>»), así queda
 * en el historial de versiones y se puede volver atrás en el panel.
 * Si en el panel hay un borrador SIN publicar, no se cambia nada por aquí (publicarlo de paso
 * subiría cambios de otra persona que nadie revisó): se pide publicarlo o descartarlo primero.
 */

const label = <N extends AssistantNodeId>(node: N, field: string) =>
  (ASSISTANT_FIELD_LABELS[node] as Record<string, string>)[field] ?? field

const ON = { on: 'Encendido', off: 'Apagado' }

/** Como `FieldSpec`, con la etiqueta opcional (por defecto, la del panel). */
type NodeField = FieldSpec extends infer F
  ? F extends FieldSpec
    ? Omit<F, 'label'> & { label?: string }
    : never
  : never
type NodeFields = Record<string, NodeField>

interface NodeArea {
  key: CopilotSettingsArea
  node: AssistantNodeId
  title: string
  fields: NodeFields
}

const NODE_AREAS: NodeArea[] = [
  {
    key: 'after_hours',
    node: 'hours',
    title: 'Fuera del horario',
    fields: {
      after_hours_mode: {
        type: 'enum',
        options: {
          answer_and_promise: 'Responde y promete contacto',
          answer_and_escalate_now: 'Responde y escala de inmediato',
        },
      },
      after_hours_guide: { type: 'text', max: 300 },
      holidays_closed: { type: 'bool' },
    },
  },
  {
    key: 'scheduling',
    node: 'scheduling',
    title: 'Agenda de visitas',
    fields: {
      enabled: { type: 'bool', label: 'Agenda visitas solo', ...ON },
      duration_minutes: { type: 'int' },
      buffer_minutes: { type: 'int' },
      min_notice_hours: { type: 'int' },
      horizon_days: { type: 'int' },
      slots_to_offer: { type: 'int' },
      auto_confirm: { type: 'bool' },
      allow_reschedule: { type: 'bool' },
      allow_cancel: { type: 'bool' },
    },
  },
  {
    key: 'listen_window',
    node: 'rules',
    title: 'Ventana de escucha',
    fields: {
      reply_wait_min_seconds: { type: 'int' },
      reply_wait_max_seconds: { type: 'int' },
      reply_wait_cap_seconds: { type: 'int' },
    },
  },
  {
    key: 'tone',
    node: 'style',
    title: 'Tono y estilo',
    fields: {
      address_as: { type: 'enum', options: { tu: 'Tú', usted: 'Usted' } },
      emojis: { type: 'enum', options: { none: 'Ninguno', few: 'Pocos', normal: 'Normales' } },
      regional: { type: 'enum', options: { neutral: 'Neutro', colombian: 'Colombiano' } },
      length: { type: 'enum', options: { short: 'Cortas', medium: 'Medianas' } },
      creativity: { type: 'int' },
    },
  },
  {
    key: 'escalation',
    node: 'escalation',
    title: 'Cuándo escala a una persona',
    fields: {
      reasons: {
        type: 'list',
        options: {
          asks_for_human: 'Pide hablar con una persona',
          complaint: 'Queja o reclamo',
          negotiation: 'Quiere negociar el precio',
          sell_or_consign: 'Quiere vender o consignar',
          unanswered_question: 'Pregunta que no sabe responder',
          upset_client: 'Cliente molesto',
          financing: 'Financiación o crédito',
        },
      },
      client_message_guide: { type: 'text', max: 300 },
      pause_bot: { type: 'bool' },
      keep_active_on_info: { type: 'bool' },
    },
  },
  {
    key: 'spam',
    node: 'rules',
    title: 'Detector de spam',
    fields: {
      spam_protection: { type: 'bool', ...ON },
      spam_sensitivity: {
        type: 'enum',
        options: { low: 'Baja', medium: 'Media', high: 'Alta' },
      },
    },
  },
  {
    key: 'welcome',
    node: 'welcome',
    title: 'Bienvenida',
    fields: {
      assistant_name: { type: 'text', max: 40, nullable: true },
      greeting_guide: { type: 'text', max: 600 },
      mention_catalog: { type: 'bool' },
    },
  },
]

const specsOf = (a: NodeArea): Record<string, FieldSpec> =>
  Object.fromEntries(
    Object.entries(a.fields).map(([k, f]) => [k, { ...f, label: f.label ?? label(a.node, k) }]),
  ) as Record<string, FieldSpec>

const nodeValues = (cfg: AssistantConfig, node: AssistantNodeId) =>
  cfg.nodes[node] as unknown as Record<string, unknown>

/** Borrador sin publicar en el panel → no se cambia nada por aquí (ver arriba). */
function draftPending(ctx: ActionCtx, state: AssistantState): string | null {
  if (!state.changedNodes.length) return null
  const who = state.draftUpdatedBy?.fullName
  return `En la plataforma hay cambios del Empleado IA sin publicar${who ? ` (de ${who})` : ''}. Publícalos o descártalos primero en ${panelUrl(ctx, '/empleado-ia')}: si lo cambio por aquí se publicarían también esos.`
}

/** El cambio aplicado sobre la configuración completa, validado como el panel. */
function validated(
  state: AssistantState,
  node: AssistantNodeId,
  patch: Record<string, unknown>,
  specs: Record<string, FieldSpec>,
): string | null {
  const draft = state.draft
  const next = {
    ...draft,
    nodes: { ...draft.nodes, [node]: { ...nodeValues(draft, node), ...patch } },
  }
  const parsed = assistantConfigSchema.safeParse(next)
  if (parsed.success) return null
  const labels = Object.fromEntries(Object.entries(specs).map(([k, s]) => [k, s.label]))
  return `No puedo guardar eso:\n${zodText(parsed.error, labels)}`
}

/** Publicar con la nota de WhatsApp (queda en Empleado IA › Versiones). */
async function publishNode(
  ctx: ActionCtx,
  a: NodeArea,
  payload: Record<string, unknown>,
): Promise<string> {
  const state = await getState(ctx.scope)
  const pending = draftPending(ctx, state)
  if (pending) throw errors.conflict(pending)
  assertUnchanged(nodeValues(state.draft, a.node), payload.before as Record<string, unknown>)
  const patch = payload.patch as Record<string, unknown>
  const saved = await patchDraftNode(ctx.scope, a.node, {
    expectedRevision: state.draftRevision,
    values: patch,
  })
  const note = `Desde WhatsApp por ${ctx.member.name}: ${a.title}`.slice(0, 300)
  try {
    const done = await publish(ctx.scope, { expectedRevision: saved.draftRevision, note })
    return `✅ ${a.title}: publicado en el Empleado IA (versión ${done.published?.number ?? '—'}). Aplica desde el próximo mensaje de un cliente.`
  } catch (err) {
    // Nunca queda un borrador a medias: se vuelve a lo publicado.
    await discardDraft(ctx.scope, { expectedRevision: saved.draftRevision }).catch(() => null)
    throw err
  }
}

function nodeArea(a: NodeArea): SettingsArea {
  const specs = specsOf(a)
  return {
    key: a.key,
    hint: Object.entries(specs)
      .map(([k, s]) =>
        s.type === 'enum' || s.type === 'list' ? `${k} (${Object.keys(s.options).join('|')})` : k,
      )
      .join(', '),
    async show(ctx) {
      const state = await getState(ctx.scope)
      const note = state.changedNodes.length ? ['(Hay cambios sin publicar en la plataforma.)'] : []
      // Se muestra lo PUBLICADO: lo que hoy usa el Empleado IA con los clientes.
      const { config } = await getPublishedAssistantConfig(ctx.deps.data, ctx.scope.auth.tenant.id)
      return [`⚙️ *${a.title}*`, ...currentLines(specs, nodeValues(config, a.node)), ...note]
    },
    async prepare(ctx, changes): Promise<AreaResult> {
      const state = await getState(ctx.scope)
      const pending = draftPending(ctx, state)
      if (pending) return fail(pending, 'conflict')
      const r = flatChanges(specs, nodeValues(state.draft, a.node), changes)
      if (!r.ok) return r.result
      const invalid = validated(state, a.node, r.value.patch, specs)
      if (invalid) return fail(invalid)
      return {
        ok: true,
        payload: { area: a.key, patch: r.value.patch, before: r.value.before },
        lines: [
          `⚙️ *${a.title}* (Empleado IA):`,
          ...r.value.lines,
          'Al confirmar lo PUBLICO (queda en Empleado IA › Versiones y se puede volver atrás).',
        ],
      }
    },
    apply: (ctx, payload) => publishNode(ctx, a, payload),
  }
}

export const ASSISTANT_NODE_AREAS: SettingsArea[] = NODE_AREAS.map(nodeArea)
