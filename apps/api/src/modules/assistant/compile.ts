import {
  API_ONLY_RULE_FIELDS,
  ASSISTANT_SCHEMA_VERSION,
  type AssistantConfig,
  type AssistantRuntime,
  type AssistantTool,
  CREATIVITY_TEMPERATURE,
  LEGAL_DOCUMENTS,
  MEMORY_DEPTH_BUDGET,
} from '@inmobiliaria/contracts'
import type { TenantInfo } from '../messaging/store'
import { teamHours } from './hours'

/*
 * `compileRuntime` (ASISTENTE-CONFIGURABLE.md §5.4): configuración del asistente (publicada,
 * borrador o una versión) + datos de la empresa → bloque `assistant_config` de `/agent/run`
 * (contrato `assistantRuntimeSchema`, docs/api/ai-service.md §A.2b), y `tenant_profile`.
 * Una sola construcción para producción, el chat de prueba y las evaluaciones. Función pura.
 */

export type RuntimeMode = AssistantRuntime['version']['mode']

export interface RuntimeVersion {
  id: string | null
  number: number | null
  mode: RuntimeMode
}

/**
 * Herramientas que siempre están (memoria, lead, escalación, catálogo y, desde la ficha de
 * una propiedad, la información pública de la inmobiliaria y la pausa del propio asistente;  * «sin respuesta» para un turno que no la necesita).
 */
const ALWAYS_TOOLS: readonly AssistantTool[] = [
  'buscar_propiedades',
  'ver_propiedad',
  'info_inmobiliaria',
  'enviar_media',
  'actualizar_lead',
  'consultar_historial',
  'crear_escalacion',
  'pausar_conversacion',
  'sin_respuesta',
]

/** Herramientas habilitadas por los nodos (la IA solo declara y ejecuta estas). */
export function enabledTools(config: AssistantConfig): AssistantTool[] {
  const { scheduling, reminders, rules, knowledge } = config.nodes
  const tools = [...ALWAYS_TOOLS]
  // con el nodo Conocimiento encendido la IA puede buscar en los documentos cuando lo
  // necesite (el turno la quita si la inmobiliaria no tiene documentos listos y visibles).
  if (knowledge.enabled) tools.push('buscar_conocimiento')
  // marcar spam solo si la inmobiliaria tiene encendida la detección (la API lo valida).
  if (rules.spam_protection) tools.push('marcar_spam')
  if (scheduling.enabled) {
    tools.push('consultar_disponibilidad', 'solicitar_cita')
    if (scheduling.allow_reschedule) tools.push('reprogramar_cita')
    if (scheduling.allow_cancel) tools.push('cancelar_cita')
    if (reminders.enabled && reminders.ask_confirmation) tools.push('confirmar_asistencia')
  }
  return tools
}

/** los umbrales del antiabuso los usa la API (`messaging/abuse`); no viajan a la IA. */
function withoutAbuse(rules: AssistantConfig['nodes']['rules']) {
  const out: Record<string, unknown> = { ...rules }
  for (const f of API_ONLY_RULE_FIELDS) delete out[f]
  return out as Omit<typeof rules, (typeof API_ONLY_RULE_FIELDS)[number]>
}

/** Enlaces del catálogo público: listado `/p/{slug}` y ficha `/p/{slug}/propiedades/{id}`. */
export function catalogUrls(publicAppUrl: string, slug: string) {
  const base = `${publicAppUrl.replace(/\/+$/, '')}/p/${slug}`
  return { list_url: base, property_url: `${base}/propiedades/{id}` }
}

export function compileRuntime(
  config: AssistantConfig,
  data: { version: RuntimeVersion; info: TenantInfo; publicAppUrl: string; now: Date },
): AssistantRuntime {
  const { nodes } = config
  const { info } = data
  const depth = MEMORY_DEPTH_BUDGET[nodes.memory.depth]
  const creativity = nodes.style.creativity as keyof typeof CREATIVITY_TEMPERATURE
  return {
    schema_version: ASSISTANT_SCHEMA_VERSION,
    version: data.version,
    tools: enabledTools(config),
    model: { temperature: CREATIVITY_TEMPERATURE[creativity] },
    limits: {
      max_properties: nodes.search.max_properties,
      rag_max_chars: nodes.knowledge.enabled ? nodes.knowledge.max_context_chars : 0,
      history_token_budget: depth.tokens,
      history_max_messages: depth.messages,
    },
    nodes: {
      ...nodes,
      rules: withoutAbuse(nodes.rules),
      hours: {
        ...nodes.hours,
        ...teamHours(
          {
            workingHours: info.settings.working_hours,
            timezone: info.settings.timezone,
            country: info.settings.country,
            holidaysClosed: nodes.hours.holidays_closed,
          },
          data.now,
        ),
      },
    },
    catalog: catalogUrls(data.publicAppUrl, info.slug),
  }
}

/** Datos de la inmobiliaria para presentarse (`tenant_profile`, §A.2b). */
export function tenantProfile(info: TenantInfo, config: AssistantConfig, publicAppUrl: string) {
  const base = publicAppUrl.replace(/\/+$/, '')
  return {
    name: info.name,
    // El saludo es una GUÍA del primer contacto. Sale de la configuración del asistente (sin
    // versión, ya trae el `bot_greeting` anterior): vaciarlo en el módulo no lo resucita.
    greeting: config.nodes.welcome.greeting_guide || null,
    working_hours: info.settings.working_hours,
    timezone: info.settings.timezone,
    catalog_url: catalogUrls(publicAppUrl, info.slug).list_url,
    privacy_policy_url: `${base}${LEGAL_DOCUMENTS.privacy.path}`,
  }
}
