import {
  type AssistantTrace,
  type AssistantTraceStep,
  COPILOT_ACTION_KIND_LABELS,
  type CopilotActionKind,
} from '@inmobiliaria/contracts'
import type { StepNote } from '../../lib/step-trace'

/*
 * De los pasos guardados de un turno del copiloto (`copilot_turn_traces`) a la MISMA traza
 * que muestra la Bandeja bajo los mensajes de clientes (`AssistantTrace`, componente `TurnTrace`):
 * «Pensó 3 s · 4 pasos ›» y, abierta, cada paso con su resultado. Las palabras las pone el servidor
 * (español); solo metadatos: intención, consultas, operaciones, reintento, errores con código y
 * referencia, transcripción, tiempo y consumo de la IA, descartes del filtro.
 */

const INTENTS: Record<string, string> = {
  answer: 'responder',
  query: 'consultar datos',
  actions: 'proponer cambios',
  show_property: 'mostrar la ficha',
  show_photos: 'mostrar fotos',
  improve_message: 'mejorar un mensaje',
  platform_only: 'se hace en la plataforma',
}

/** Motivos de descarte del filtro (gate.ts) para una persona ya reconocida. */
const IGNORED: Record<string, string> = {
  rate_limited: 'demasiados mensajes en un minuto',
  no_permission: 'la persona no tiene permisos en el copiloto',
  not_addressed: 'no iba dirigido al copiloto',
  no_text: 'sin texto ni foto',
  copilot_off: 'el copiloto está apagado',
  channel_not_qr: 'la línea no es por QR',
}

const str = (v: unknown) => (typeof v === 'string' && v ? v : null)
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
const thousands = (n: number) => n.toLocaleString('es-CO')

const opsLabel = (v: unknown) =>
  (Array.isArray(v) ? v : [])
    .map((k) => COPILOT_ACTION_KIND_LABELS[k as CopilotActionKind] ?? String(k))
    .join(' · ')

function step(tool: string, ok: boolean, summary: string, ms = 0): AssistantTraceStep {
  return {
    tool: clip(tool, 60),
    step: null,
    ok,
    ms: Math.max(0, Math.round(ms)),
    summary: clip(summary, 200),
  }
}

/** Un paso guardado → paso(s) de la traza (el reintento de la IA va aparte). */
function toSteps(n: StepNote): AssistantTraceStep[] {
  const d = n.details
  const ok = n.status === 'ok'
  switch (n.step) {
    case 'media_understanding': {
      const parts = [
        str(d.transcriber) ?? str(d.provider),
        num(d.seconds) ? `${num(d.seconds)} s de audio` : null,
        d.doubtful ? 'con partes dudosas' : null,
        ok ? null : str(d.reason),
      ].filter(Boolean)
      return [
        step(
          ok ? 'Transcribió la nota de voz' : 'No pudo transcribir la nota de voz',
          ok,
          parts.join(' · '),
          num(d.duration_ms),
        ),
      ]
    }
    case 'copilot_ai': {
      const tin = num(d.tokens_in)
      const tout = num(d.tokens_out)
      const usage = [
        str(d.model),
        tin + tout
          ? `${thousands(tin + tout)} tokens (entrada ${thousands(tin)} · salida ${thousands(tout)})`
          : null,
      ].filter(Boolean)
      const out = [
        step(
          ok ? 'Consultó la IA' : 'La IA no dio una respuesta válida',
          ok,
          usage.join(' · ') || (ok ? '' : `Resultado: ${str(d.outcome) ?? 'sin respuesta'}`),
          num(d.duration_ms),
        ),
      ]
      if (num(d.retries) > 0) {
        const why = str(d.invalid_reason)
        out.push(
          step(
            'Reintentó: la primera respuesta no sirvió',
            !why,
            why ? `Motivo ai_invalid: ${why}` : 'La segunda respuesta sí sirvió',
          ),
        )
      }
      return out
    }
    case 'copilot_turn': {
      const intent = str(d.intent) ?? ''
      const skipped = num(d.skipped_ops)
      return [
        step(
          'Entendió el pedido',
          true,
          `Intención: ${INTENTS[intent] ?? intent} (${intent})${skipped ? ` · ${skipped} operación(es) descartada(s)` : ''}`,
        ),
      ]
    }
    case 'copilot_query': {
      const lines = num(d.lines)
      return [
        // El código va en el resumen: la etiqueta del paso cambia «_» por espacios (TurnTrace).
        step(
          'Consultó datos',
          true,
          `${str(d.action) ?? 'consulta'} · respondió ${lines} ${lines === 1 ? 'línea' : 'líneas'}`,
        ),
      ]
    }
    case 'copilot_proposal':
      return [step('Propuso cambios (esperan el SÍ)', true, opsLabel(d.ops))]
    case 'copilot_applied':
      return [step(ok ? 'Aplicó los cambios' : 'Aplicó con errores', ok, opsLabel(d.ops))]
    case 'copilot_reaction': {
      const yes = d.vote === 'yes'
      const result = str(d.result) ?? ''
      const outcome: Record<string, string> = {
        applied: 'se aplicaron los cambios',
        cancelled: 'se canceló la propuesta',
        failed: 'los cambios no se pudieron aplicar',
        pending: 'la propuesta sigue pendiente',
        expired: 'la propuesta ya había vencido',
      }
      return [
        step(
          yes ? 'Confirmó con una reacción (👍)' : 'Canceló con una reacción (👎)',
          ok,
          `Resultado: ${outcome[result] ?? (result || 'sin dato')} (${result || 'unknown'}) · ${str(d.chat) ?? 'chat'}`,
        ),
      ]
    }
    case 'copilot_help':
      return [step('Respondió la ayuda (sin IA)', true, 'Menú fijo según su nivel')]
    case 'copilot_ignored': {
      const reason = str(d.reason) ?? ''
      return [step('Descartado por el filtro', false, `${IGNORED[reason] ?? reason} (${reason})`)]
    }
    case 'copilot_error': {
      const parts = [
        `código ${str(d.code) ?? 'desconocido'}`,
        str(d.ref) ? `ref. ${str(d.ref)}` : null,
        str(d.stage) ? `etapa ${str(d.stage)}` : null,
        str(d.action) ? `acción ${str(d.action)}` : null,
        str(d.reason) ? `motivo ${str(d.reason)}` : null,
        d.retried ? 'con reintento' : null,
      ].filter(Boolean)
      return [step('Error', false, parts.join(' · '))]
    }
    default:
      return [step('Paso', ok, n.step)]
  }
}

export function buildCopilotTrace(row: {
  id: string
  kind: string
  trace: unknown
  durationMs: number
  createdAt: Date
}): AssistantTrace {
  const notes = ((row.trace as { steps?: StepNote[] } | null)?.steps ?? []).filter(
    (n): n is StepNote => typeof n?.step === 'string' && typeof n.details === 'object',
  )
  const steps = notes.flatMap(toSteps).slice(0, 30)
  const ignored = notes.find((n) => n.step === 'copilot_ignored')
  const error = notes.find((n) => n.step === 'copilot_error')
  const reason = ignored
    ? `Descartado: ${IGNORED[str(ignored.details.reason) ?? ''] ?? str(ignored.details.reason) ?? 'filtro'}`
    : error
      ? `Terminó con el error ${str(error.details.code) ?? 'desconocido'}${str(error.details.ref) ? ` (ref. ${str(error.details.ref)})` : ''}`
      : null
  return {
    id: row.id,
    outcome: row.kind === 'filtered' ? 'no_reply' : 'replied',
    reason,
    durationMs: Math.max(0, Math.round(row.durationMs)),
    steps,
    reasoning: null,
    createdAt: row.createdAt.toISOString(),
  }
}
