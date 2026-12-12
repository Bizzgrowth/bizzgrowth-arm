import { AI_PROVIDER_LABELS, type AiFailureKind, type AiProvider } from '@inmobiliaria/contracts'
import { type CleanAttempt, cleanAttempts } from '../ai-usage/daily'
import type { AgentTurnOutcome } from '../assistant/agent-request'

/*
 * ¿El turno falló por la IA? y, si sí, de qué tipo y por qué. El motivo es la LISTA
 * de todos los intentos fallidos de `usage.attempts`, en orden, con el proveedor, el modelo y la
 * causa en español; sin intentos (IA sin configurar o caída) se dice así. Nunca claves, trazas
 * ni el texto del proveedor. «Respondió vacío pero está disponible» NO es una falla aquí.
 */

export interface AiFailure {
  kind: AiFailureKind
  /** Varias líneas: «Intentos fallidos:\n1) DeepSeek · deepseek-flash: sin saldo…». */
  reason: string
  /** Una línea para la escalación («DeepSeek · deepseek-flash: sin saldo; …»). */
  summary: string
}

/** Causa del intento (la IA agrupa 402/429 en `rate_limit`). */
export const ATTEMPT_ERROR_LABELS: Record<string, string> = {
  auth: 'clave inválida',
  rate_limit: 'sin saldo o límite de uso',
  server: 'caído',
  timeout: 'tardó demasiado',
  connection: 'sin conexión',
  bad_request: 'petición rechazada',
}

const providerName = (p: string) => AI_PROVIDER_LABELS[p as AiProvider] ?? (p || 'Proveedor')

function attemptLine(a: CleanAttempt): string {
  const cause = a.error ? ATTEMPT_ERROR_LABELS[a.error] : 'no respondió'
  return `${providerName(a.provider)} · ${a.model || 'modelo sin nombre'}: ${cause}`
}

const NO_ATTEMPTS: Record<'deadline' | 'not_configured' | 'unavailable', string> = {
  deadline: 'La IA tardó demasiado en responder (plazo vencido).',
  not_configured: 'La IA no está configurada en el servidor: no hay ningún proveedor con clave.',
  unavailable: 'El servicio de IA no respondió (no hubo intentos con ningún proveedor).',
}

function kindOf(failed: CleanAttempt[]): AiFailureKind {
  const errors = new Set(failed.map((a) => a.error))
  if (errors.size === 1 && errors.has('rate_limit')) return 'rate_limit'
  if (errors.size === 1 && errors.has('auth')) return 'auth'
  return 'providers_down'
}

function build(kind: AiFailureKind, failed: CleanAttempt[]): AiFailure {
  if (failed.length === 0) {
    const text = NO_ATTEMPTS[kind as keyof typeof NO_ATTEMPTS] ?? NO_ATTEMPTS.unavailable
    return { kind, reason: text, summary: text }
  }
  const lines = failed.map(attemptLine)
  const deadline = kind === 'deadline' ? '\nSe venció el plazo del turno.' : ''
  return {
    kind,
    reason: `Intentos fallidos:\n${lines.map((l, i) => `${i + 1}) ${l}`).join('\n')}${deadline}`,
    summary: `${lines.join('; ')}${kind === 'deadline' ? ' (plazo vencido)' : ''}`,
  }
}

/** Falla de la IA en el turno, o null si respondió (aunque fuera vacío). */
export function classifyAiFailure(o: AgentTurnOutcome): AiFailure | null {
  const r = o.result
  if (r && !r.fallback) return null
  const failed = cleanAttempts(r?.usage?.attempts).filter((a) => !a.ok)
  if (!r) {
    if (o.timedOut) return build('deadline', failed)
    if (/AI_NOT_CONFIGURED|\b503\b/.test(o.failure ?? '')) return build('not_configured', [])
    return build('unavailable', failed)
  }
  if (r.skipped_reason === 'deadline_exceeded' || r.usage?.deadline_hit === true) {
    return build('deadline', failed)
  }
  if (failed.length === 0) return build('unavailable', [])
  return build(kindOf(failed), failed)
}
