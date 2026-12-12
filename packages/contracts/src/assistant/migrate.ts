import type { z } from 'zod'
import {
  ASSISTANT_SCHEMA_VERSION,
  type AssistantConfig,
  assistantConfigSchema,
  defaultAssistantConfig,
} from './config'
import { ASSISTANT_NODE_SCHEMAS, RULES_EXTRA_INSTRUCTIONS_MAX } from './node-schemas'
import { ASSISTANT_NODE_IDS } from './nodes'

/*
 * Lectura de configuraciones GUARDADAS (borrador y versiones inmutables) de cualquier
 * `schema_version`: las versiones viejas siguen legibles.
 *
 *  - `schema_version: 0` = SIEMBRA desde la configuración anterior (migración 0282 y primera
 *    visita al módulo): `{ schema_version: 0, legacy: { bot_prompt, bot_greeting, reminders } }`
 *    con los valores TAL CUAL estaban. La conversión vive solo aquí (`assistantConfigFromLegacy`),
 *    así la migración SQL no duplica reglas.
 *  - `schema_version: 1` = primera versión del módulo. Al pasar a 2 el álbum automático
 *    queda APAGADO aunque estuviera guardado encendido (era el valor por defecto y mandaba el
 *    álbum entero de cada inmueble del listado: 30 fotos en un turno); los campos nuevos del nodo
 *    Búsqueda (`list_max`, `media_per_property`, `media_per_turn`) toman su valor por defecto.
 *  - `schema_version: 2` → 3: el nodo Recordatorios deja de tener las horas fijas
 *    (`remind_24h`/`remind_1h`) y pasa a `first_reminder`/`final_reminder` con sus horas. Se
 *    conserva lo que el admin guardó (encendido o apagado, viendo «24 h antes» y «1 h antes»)
 *    con esas horas (24 y 1); el margen después de agendar toma su valor por defecto. La siembra
 *    desde la automatización (v0, sin nodo guardado) usa las horas por defecto (24 y 2). Las versiones publicadas son
 *    inmutables (trigger de 0281), por eso se migra al leer y no con SQL: el borrador queda en la
 *    forma nueva al guardarse y las versiones viejas se leen (y restauran) ya convertidas.
 *  - `schema_version: 3` → 4: `reply_wait_seconds` (Reglas) pasa a la ventana
 *    `reply_wait_min_seconds` / `reply_wait_max_seconds` / `reply_wait_cap_seconds`. El mínimo
 *    conserva lo guardado (o 3, el valor por defecto de v3, si no estaba); el máximo y el tope toman
 *    su valor por defecto, subidos si hace falta para que mínimo ≤ máximo ≤ tope.
 *  - `schema_version: 4` → 5: nuevos valores por defecto de Recordatorios (solo el final,
 *    1 h antes, con el SÍ/NO; el primero apagado). Un nodo SIN TOCAR (igual a los valores por
 *    defecto de v3/v4, o el que dejó la conversión desde v2 sin cambios: final 1 h) pasa a los
 *    nuevos; uno personalizado conserva lo suyo (se fijan los valores de antes en lo que no estaba
 *    guardado). Ver `upgradeV4` y ASISTENTE-CONFIGURABLE.md §24.
 *  - `schema_version: 5` = esquema actual.
 * Regla: cambiar el valor por defecto de un campo que ya existe exige subir `schema_version` y
 * fijar el valor anterior en `upgradeAssistantConfig` (los documentos guardados sin ese campo lo
 * heredan del código al leerse).
 */

/** Avisos de la lectura (se muestran en el panel; no impiden usar la configuración). */
export const ASSISTANT_CONFIG_NOTICES = [
  /** Las instrucciones anteriores pasaban del tope de "Instrucciones adicionales": se cortaron. */
  'legacy_prompt_truncated',
  /** El saludo anterior pasaba del tope de la guía de bienvenida: se cortó. */
  'legacy_greeting_truncated',
  /** Algún campo guardado no era válido y se leyó con su valor por defecto. */
  'invalid_fields_reset',
] as const
export type AssistantConfigNotice = (typeof ASSISTANT_CONFIG_NOTICES)[number]

/** Datos de la configuración anterior (columnas de `tenants` y la automatización `reminders`). */
export interface AssistantLegacyInput {
  botPrompt: string | null
  botGreeting: string | null
  /** Fila `tenant_automations` de tipo `reminders` (null = no existe: valores por defecto). */
  reminders: { enabled: boolean; config: { remind_24h?: unknown; remind_1h?: unknown } } | null
}

const GREETING_MAX = 600

/** Corta a `max` unidades UTF-16 (las que cuenta Zod) sin partir un par sustituto. */
function clip(value: string, max: number): { text: string; clipped: boolean } {
  const trimmed = value.trim()
  if (trimmed.length <= max) return { text: trimmed, clipped: false }
  let cut = trimmed.slice(0, max)
  const last = cut.charCodeAt(cut.length - 1)
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1)
  return { text: cut.trimEnd(), clipped: true }
}

/**
 * Configuración anterior → configuración del asistente: `bot_prompt` → Reglas › instrucciones
 * adicionales, `bot_greeting` → guía de Bienvenida, automatización `reminders` → Recordatorios.
 * El horario del equipo (`settings.working_hours`) NO se copia: es un dato de la empresa que se
 * edita en Configuración y no se versiona (§5.2).
 */
export function assistantConfigFromLegacy(legacy: AssistantLegacyInput): {
  config: AssistantConfig
  notices: AssistantConfigNotice[]
} {
  const notices: AssistantConfigNotice[] = []
  const prompt = clip(legacy.botPrompt ?? '', RULES_EXTRA_INSTRUCTIONS_MAX)
  const greeting = clip(legacy.botGreeting ?? '', GREETING_MAX)
  if (prompt.clipped) notices.push('legacy_prompt_truncated')
  if (greeting.clipped) notices.push('legacy_greeting_truncated')
  const r = legacy.reminders
  const bool = (v: unknown) => (typeof v === 'boolean' ? v : true)
  const config = assistantConfigSchema.parse({
    nodes: {
      welcome: { greeting_guide: greeting.text },
      rules: { extra_instructions: prompt.text },
      // La automatización heredada solo decía encendido/apagado (se sembraba al registrarse): las
      // horas toman los valores por defecto del nodo. con los dos encendidos (como
      // se sembraba) es «sin tocar» y queda con los valores por defecto nuevos; si apagó alguno,
      // se respeta lo que eligió.
      reminders: r
        ? bool(r.config.remind_24h) && bool(r.config.remind_1h)
          ? { enabled: r.enabled }
          : {
              enabled: r.enabled,
              first_reminder: bool(r.config.remind_24h),
              final_reminder: bool(r.config.remind_1h),
            }
        : {},
    },
  })
  return { config, notices }
}

/** Documento de siembra (`schema_version: 0`): lo mismo que escribe la migración 0282. */
export function assistantLegacySeedDoc(legacy: AssistantLegacyInput): Record<string, unknown> {
  return {
    schema_version: 0,
    legacy: {
      bot_prompt: legacy.botPrompt,
      bot_greeting: legacy.botGreeting,
      reminders: legacy.reminders,
    },
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

function legacyFromDoc(doc: Record<string, unknown>): AssistantLegacyInput {
  const l = isRecord(doc.legacy) ? doc.legacy : {}
  const str = (v: unknown) => (typeof v === 'string' ? v : null)
  const r = isRecord(l.reminders) ? l.reminders : null
  return {
    botPrompt: str(l.bot_prompt),
    botGreeting: str(l.bot_greeting),
    reminders: r
      ? {
          enabled: typeof r.enabled === 'boolean' ? r.enabled : true,
          config: isRecord(r.config) ? r.config : {},
        }
      : null,
  }
}

/** Lleva un documento guardado (de cualquier versión) a la forma del esquema actual. */
export function upgradeAssistantConfig(raw: unknown): {
  doc: unknown
  notices: AssistantConfigNotice[]
} {
  if (!isRecord(raw)) return { doc: {}, notices: [] }
  if (raw.schema_version === 0) {
    const { config, notices } = assistantConfigFromLegacy(legacyFromDoc(raw))
    return { doc: config, notices }
  }
  return {
    doc: {
      ...upgradeV4(upgradeV3(upgradeV2(upgradeV1(raw)))),
      schema_version: ASSISTANT_SCHEMA_VERSION,
    },
    notices: [],
  }
}

const versionOf = (raw: Record<string, unknown>) =>
  typeof raw.schema_version === 'number' ? raw.schema_version : ASSISTANT_SCHEMA_VERSION

/** v1 → v2: apaga el álbum automático del nodo Búsqueda. */
function upgradeV1(raw: Record<string, unknown>): Record<string, unknown> {
  if (versionOf(raw) >= 2 || !isRecord(raw.nodes)) return raw
  const search = isRecord(raw.nodes.search) ? raw.nodes.search : {}
  return { ...raw, nodes: { ...raw.nodes, search: { ...search, auto_album: false } } }
}

/**
 * v2 → v3: `remind_24h`/`remind_1h` → `first_reminder`/`final_reminder` con las horas con
 * que funcionaban (24 y 1). Un valor que no sea booleano lo resuelve la lectura tolerante.
 */
function upgradeV2(raw: Record<string, unknown>): Record<string, unknown> {
  if (versionOf(raw) >= 3 || !isRecord(raw.nodes)) return raw
  const { remind_24h, remind_1h, ...rest } = isRecord(raw.nodes.reminders)
    ? raw.nodes.reminders
    : {}
  const reminders = {
    ...rest,
    ...(remind_24h === undefined ? {} : { first_reminder: remind_24h }),
    ...(remind_1h === undefined ? {} : { final_reminder: remind_1h }),
    first_reminder_hours: 24,
    final_reminder_hours: 1,
  }
  return { ...raw, nodes: { ...raw.nodes, reminders } }
}

/** Valor por defecto de `reply_wait_seconds` en v3 (lo que veía quien no lo cambió). */
const V3_REPLY_WAIT_SECONDS = 3
/**
 * Máximo y tope con que nació la ventana en v4. Fijos aquí: si cambian los valores por
 * defecto (`REPLY_WAIT_DEFAULTS`), una configuración v3 se sigue leyendo igual que antes.
 */
const V4_REPLY_WAIT = { max: 8, cap: 20 } as const

/** v3 → v4: `reply_wait_seconds` → ventana mínimo / máximo / tope. */
function upgradeV3(raw: Record<string, unknown>): Record<string, unknown> {
  if (versionOf(raw) >= 4 || !isRecord(raw.nodes)) return raw
  const { reply_wait_seconds, ...rest } = isRecord(raw.nodes.rules) ? raw.nodes.rules : {}
  const saved =
    typeof reply_wait_seconds === 'number' && Number.isInteger(reply_wait_seconds)
      ? reply_wait_seconds
      : V3_REPLY_WAIT_SECONDS
  const min = Math.min(Math.max(saved, 1), 30)
  const max = Math.max(V4_REPLY_WAIT.max, min)
  const rules = {
    ...rest,
    reply_wait_min_seconds: min,
    reply_wait_max_seconds: max,
    reply_wait_cap_seconds: Math.max(V4_REPLY_WAIT.cap, max),
  }
  return { ...raw, nodes: { ...raw.nodes, rules } }
}

/**
 * Valores por defecto de Recordatorios en v3/v4 (lo que veía quien no tocó el nodo). Un nodo es
 * «sin tocar» si cada campo del plan es el de entonces; el final admite 2 (v3/v4) o 1 (lo que
 * dejó la conversión desde v2, «24 h y 1 h» encendidos, que nadie eligió en el panel).
 */
const V4_REMINDERS = {
  first_reminder: true,
  first_reminder_hours: 24,
  ask_confirmation: true,
  final_reminder: true,
  final_reminder_hours: 2,
  min_gap_hours: 8,
} as const
const UNTOUCHED_FINAL_HOURS: readonly unknown[] = [1, 2]

/**
 * v4 → v5: un nodo de Recordatorios sin tocar pasa a los valores por defecto nuevos (solo
 * el final, 1 h antes, con el SÍ/NO). Uno personalizado conserva lo suyo: lo que no estaba
 * guardado toma el valor por defecto de ENTONCES (el código ya no lo da).
 */
function upgradeV4(raw: Record<string, unknown>): Record<string, unknown> {
  if (versionOf(raw) >= 5 || !isRecord(raw.nodes)) return raw
  const saved = isRecord(raw.nodes.reminders) ? raw.nodes.reminders : {}
  const old = { ...V4_REMINDERS, ...saved }
  const untouched =
    old.first_reminder === true &&
    old.first_reminder_hours === 24 &&
    old.ask_confirmation === true &&
    old.final_reminder === true &&
    UNTOUCHED_FINAL_HOURS.includes(old.final_reminder_hours) &&
    old.min_gap_hours === 8
  const plan = Object.keys(V4_REMINDERS)
  const reminders = untouched
    ? Object.fromEntries(Object.entries(saved).filter(([k]) => !plan.includes(k)))
    : old
  return { ...raw, nodes: { ...raw.nodes, reminders } }
}

/** Nodo tolerante: cada campo inválido o ausente cae a su valor por defecto. */
function tolerantNode(schema: z.ZodObject, raw: unknown): Record<string, unknown> {
  const full = schema.safeParse(isRecord(raw) ? raw : {})
  if (full.success) return full.data as Record<string, unknown>
  const src = isRecord(raw) ? raw : {}
  const out: Record<string, unknown> = {}
  for (const [key, field] of Object.entries(schema.shape) as [string, z.ZodType][]) {
    const r = field.safeParse(src[key])
    out[key] = r.success ? r.data : field.parse(undefined)
  }
  return schema.parse(out) as Record<string, unknown>
}

/**
 * Lee un documento guardado SIN romper: versión vieja → actual; campos inválidos → su valor por
 * defecto (con el aviso `invalid_fields_reset`); si aun así fallan las reglas entre nodos, se
 * restablecen los nodos señalados. Nunca lanza.
 */
export function parseAssistantConfig(raw: unknown): {
  config: AssistantConfig
  notices: AssistantConfigNotice[]
} {
  const { doc, notices } = upgradeAssistantConfig(raw)
  const direct = assistantConfigSchema.safeParse(doc)
  if (direct.success) return { config: direct.data, notices }
  const out = [...notices, 'invalid_fields_reset' as const]
  const nodesRaw = isRecord(doc) && isRecord(doc.nodes) ? doc.nodes : {}
  const nodes: Record<string, unknown> = {}
  for (const id of ASSISTANT_NODE_IDS) {
    nodes[id] = tolerantNode(ASSISTANT_NODE_SCHEMAS[id] as unknown as z.ZodObject, nodesRaw[id])
  }
  const second = assistantConfigSchema.safeParse({ nodes })
  if (second.success) return { config: second.data, notices: out }
  for (const issue of second.error.issues) {
    const node = issue.path[1]
    if (typeof node === 'string' && node in nodes) nodes[node] = {}
    else return { config: defaultAssistantConfig(), notices: out }
  }
  const third = assistantConfigSchema.safeParse({ nodes })
  return { config: third.success ? third.data : defaultAssistantConfig(), notices: out }
}
