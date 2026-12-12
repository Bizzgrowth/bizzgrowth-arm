import { z } from 'zod'
import { ASSISTANT_NODE_SCHEMAS, type AssistantNodes } from './node-schemas'
import type { AssistantNodeId } from './nodes'

/*
 * Configuración completa del asistente (`assistant_configs.draft` y
 * `assistant_config_versions.config`): `{ schema_version, nodes: { <nodo>: {...} } }`.
 * Reglas entre nodos (ASISTENTE-CONFIGURABLE.md §4.4):
 *  - Agendamiento apagado ⇒ Recordatorios apagado (se normaliza, no es un error);
 *  - la cancelación tardía es menor que el horizonte de la agenda;
 *  - la suma de los textos libres no pasa de `ASSISTANT_FREE_TEXT_MAX`;
 *  - los motivos de escalación fijos no se desmarcan (en el esquema del nodo);
 *  - la ventana antes de responder: mínimo ≤ máximo ≤ tope.
 */

/** Versión ACTUAL del esquema. 0 = siembra desde la configuración anterior (ver `migrate.ts`). */
export const ASSISTANT_SCHEMA_VERSION = 5
/** Tope de la suma de textos libres de todos los nodos. */
export const ASSISTANT_FREE_TEXT_MAX = 8000
/** Tope del documento guardado (lo repite el CHECK de la base con `pg_column_size`). */
export const ASSISTANT_CONFIG_MAX_BYTES = 64 * 1024

// `prefault({})`: el valor por defecto PASA por el esquema del nodo (con `default` quedaría `{}`).
const S = ASSISTANT_NODE_SCHEMAS
const nodesSchema = z.object({
  welcome: S.welcome.prefault({}),
  hours: S.hours.prefault({}),
  qualification: S.qualification.prefault({}),
  search: S.search.prefault({}),
  scheduling: S.scheduling.prefault({}),
  reminders: S.reminders.prefault({}),
  escalation: S.escalation.prefault({}),
  knowledge: S.knowledge.prefault({}),
  memory: S.memory.prefault({}),
  rules: S.rules.prefault({}),
  style: S.style.prefault({}),
} satisfies Record<AssistantNodeId, z.ZodType>)

/** Caracteres de texto libre de la configuración (para el tope total). */
export function assistantFreeTextLength(nodes: AssistantNodes): number {
  const sum = (list: string[]) => list.reduce((n, s) => n + s.length, 0)
  return sum([
    nodes.welcome.greeting_guide,
    nodes.hours.after_hours_guide,
    ...nodes.qualification.custom_questions,
    nodes.escalation.client_message_guide,
    ...nodes.rules.never_say.map((r) => r.text),
    ...nodes.rules.out_of_scope,
    nodes.rules.extra_instructions,
    ...nodes.style.examples.flatMap((e) => [e.client, e.assistant]),
  ])
}

export const assistantConfigSchema = z
  .object({
    schema_version: z.literal(ASSISTANT_SCHEMA_VERSION).default(ASSISTANT_SCHEMA_VERSION),
    nodes: nodesSchema.prefault({}),
  })
  .superRefine((cfg, ctx) => {
    const s = cfg.nodes.scheduling
    if (s.late_cancel_hours >= s.horizon_days * 24) {
      ctx.addIssue({
        code: 'custom',
        path: ['nodes', 'scheduling', 'late_cancel_hours'],
        message: 'La cancelación tardía debe ser menor que el horizonte de la agenda',
      })
    }
    const r = cfg.nodes.rules
    if (r.reply_wait_max_seconds < r.reply_wait_min_seconds) {
      ctx.addIssue({
        code: 'custom',
        path: ['nodes', 'rules', 'reply_wait_max_seconds'],
        message:
          'La espera si sigue escribiendo no puede ser menor que el silencio antes de responder',
      })
    }
    if (r.reply_wait_cap_seconds < r.reply_wait_max_seconds) {
      ctx.addIssue({
        code: 'custom',
        path: ['nodes', 'rules', 'reply_wait_cap_seconds'],
        message: 'El tope no puede ser menor que la espera si sigue escribiendo',
      })
    }
    const total = assistantFreeTextLength(cfg.nodes)
    if (total > ASSISTANT_FREE_TEXT_MAX) {
      ctx.addIssue({
        code: 'custom',
        path: ['nodes'],
        message: `Los textos libres suman ${total} caracteres (máximo ${ASSISTANT_FREE_TEXT_MAX})`,
      })
    }
  })
  .transform((cfg) =>
    cfg.nodes.scheduling.enabled || !cfg.nodes.reminders.enabled
      ? cfg
      : { ...cfg, nodes: { ...cfg.nodes, reminders: { ...cfg.nodes.reminders, enabled: false } } },
  )

export type AssistantConfig = z.output<typeof assistantConfigSchema>
export type AssistantConfigInput = z.input<typeof assistantConfigSchema>

/** Configuración con todos los valores por defecto. */
export function defaultAssistantConfig(): AssistantConfig {
  return assistantConfigSchema.parse({})
}
