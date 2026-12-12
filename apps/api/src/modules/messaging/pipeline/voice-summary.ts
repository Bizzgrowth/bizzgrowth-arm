import type { AiUsageSource } from '@inmobiliaria/contracts'
import { INBOX_MEDIA_SETTINGS_DEFAULTS, type InboxMediaSettings } from '@inmobiliaria/contracts'
import { errorMessage } from '../../../integrations/http'
import { resolveLlmChain } from '../../ai-providers/chain'
import { recordAiUsage } from '../../ai-usage/record'
import { botCtx, logStep, tenantInfo } from '../store'
import type { PipelineDeps } from './shared'

/*
 * RESUMEN DE LAS NOTAS DE VOZ LARGAS (transcripción propia `stt` + DeepSeek por la cadena
 * de la plataforma): 3 líneas y los pendientes que se dijeron.
 *   - Equipo → copiloto (`voice_summary_team`, encendido por defecto): la respuesta del copiloto
 *     lleva el resumen ARRIBA en el MISMO mensaje (copilot/turn.ts); las acciones se proponen con
 *     SÍ como siempre.
 *   - Clientes → Bandeja (`voice_summary_clients`, APAGADO por defecto: una llamada más por nota):
 *     queda en `messages.media.aiSummary` (solo equipo) junto a la transcripción.
 * Umbral `voice_summary_min_seconds` (Configuración › Bandeja). Nunca rompe el turno: sin IA o con
 * error, no hay resumen y todo sigue igual. El consumo se anota con su origen y el paso
 * `voice_summary` queda en el monitor (sin contenido).
 */

export interface VoiceSummary {
  lines: string[]
  todos: string[]
}

export type VoiceSpeaker = 'team' | 'client'

/** ¿Esta nota se resume? Duración desconocida (no OGG) = no. */
export function wantsVoiceSummary(
  inbox: Pick<
    InboxMediaSettings,
    'voice_summary_min_seconds' | 'voice_summary_team' | 'voice_summary_clients'
  >,
  speaker: VoiceSpeaker,
  seconds: number | null | undefined,
): boolean {
  const on = speaker === 'team' ? inbox.voice_summary_team : inbox.voice_summary_clients
  return on && typeof seconds === 'number' && seconds >= inbox.voice_summary_min_seconds
}

/** Ajustes de la Bandeja de la inmobiliaria (por defecto si no hay). */
export async function inboxSettingsOf(
  deps: Pick<PipelineDeps, 'data'>,
  tenantId: string,
): Promise<{ inbox: InboxMediaSettings; timezone: string; name: string }> {
  const info = await deps.data.withTenant(botCtx(tenantId), (tx) => tenantInfo(tx, tenantId))
  return {
    inbox: info?.settings.inbox ?? INBOX_MEDIA_SETTINGS_DEFAULTS,
    timezone: info?.settings.timezone ?? 'America/Bogota',
    name: info?.name ?? '',
  }
}

const clean = (items: unknown, max: number) =>
  (Array.isArray(items) ? items : [])
    .filter((s): s is string => typeof s === 'string')
    .map((s) => s.replace(/\s+/g, ' ').trim().slice(0, 200))
    .filter(Boolean)
    .slice(0, max)

/** Pide el resumen; null si la IA no está, falla o no devuelve nada útil. Nunca lanza. */
export async function summarizeVoiceNote(
  deps: PipelineDeps,
  a: {
    tenantId: string
    tenantName: string
    timezone: string
    speaker: VoiceSpeaker
    transcript: string
    seconds: number | null
    source: AiUsageSource
    leadId?: string | null
    conversationId?: string | null
  },
): Promise<VoiceSummary | null> {
  const ai = deps.integrations.ai
  if (!ai.configured || !ai.assist || !a.transcript.trim()) return null
  const started = Date.now()
  const now = deps.integrations.clock.now()
  try {
    const out = await ai.assist.summarizeVoice({
      llm: await resolveLlmChain(deps),
      tenant: { id: a.tenantId, name: a.tenantName, timezone: a.timezone },
      speaker: a.speaker,
      transcript: a.transcript.slice(0, 12_000),
      seconds: a.seconds,
    })
    const summary = { lines: clean(out.lines, 3), todos: clean(out.todos, 5) }
    const ok = summary.lines.length > 0
    await recordAiUsage(deps, {
      tenantId: a.tenantId,
      source: a.source,
      leadId: a.leadId ?? null,
      conversationId: a.conversationId ?? null,
      version: null,
      usage: out.usage ?? null,
      tools: [],
      durationMs: Date.now() - started,
      outcome: ok ? 'ok' : 'fallback',
      timezone: a.timezone,
      occurredAt: now,
    })
    await logStep(deps, {
      tenantId: a.tenantId,
      step: 'voice_summary',
      status: ok ? 'ok' : 'error',
      details: {
        speaker: a.speaker,
        seconds: a.seconds,
        lines: summary.lines.length,
        todos: summary.todos.length,
      },
    })
    return ok ? summary : null
  } catch (err) {
    deps.logger.warn({ err: errorMessage(err), speaker: a.speaker }, 'resumen de nota de voz falló')
    await logStep(deps, {
      tenantId: a.tenantId,
      step: 'voice_summary',
      status: 'error',
      details: { speaker: a.speaker, seconds: a.seconds, reason: 'ai_failed' },
    }).catch(() => null)
    return null
  }
}

/** «1:45» */
export const clock = (seconds: number | null) =>
  seconds === null ? '' : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

/** Para WhatsApp (copiloto): encabezado, viñetas y pendientes; va arriba de la respuesta. */
export function voiceSummaryForWhatsapp(s: VoiceSummary, seconds: number | null): string {
  const head = `🎙️ *Resumen de tu nota de voz*${seconds !== null ? ` (${clock(seconds)})` : ''}`
  const lines = s.lines.map((l) => `• ${l}`).join('\n')
  const todos = s.todos.length ? `\n\n*Pendientes*\n${s.todos.map((t) => `• ${t}`).join('\n')}` : ''
  return `${head}\n${lines}${todos}`
}

/** Para la Bandeja (`media.aiSummary`, texto plano bajo la burbuja). */
export function voiceSummaryForInbox(s: VoiceSummary): string {
  const lines = s.lines.map((l) => `• ${l}`).join('\n')
  const todos = s.todos.length ? `\n\nPendientes:\n${s.todos.map((t) => `• ${t}`).join('\n')}` : ''
  return `${lines}${todos}`
}
