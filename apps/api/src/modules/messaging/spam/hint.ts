import type { AssistantNodes, SpamCategory } from '@inmobiliaria/contracts'
import { classifySpam, spamSettingsOf } from './classify'

/*
 * Pista de spam para el turno de la IA (`context.spam_check`): solo cuando lo pendiente
 * es DUDOSO (algunas señales, ninguna decisión). La IA decide: `marcar_spam` si es claramente
 * spam sin interés inmobiliario, o una respuesta corta y neutral que redirige a lo inmobiliario.
 * Sin pista (null) si el detector está apagado, una persona dijo «No es spam» o es un cliente
 * con estado avanzado.
 */

export interface SpamHint {
  category: SpamCategory
  /** Señales en lenguaje simple («enlace acortado…», «premio o sorteo»). */
  signals: string[]
}

const CLIENT_STATUSES = new Set(['qualified', 'interested', 'negotiating', 'won'])

export function turnSpamHint(input: {
  texts: string[]
  rules: Partial<AssistantNodes['rules']>
  leadStatus: string
  cleared: boolean
  foreign: boolean
  trustedHosts: readonly string[]
}): SpamHint | null {
  const settings = spamSettingsOf(input.rules)
  if (!settings.enabled || input.cleared || CLIENT_STATUSES.has(input.leadStatus)) return null
  const v = classifySpam({
    pending: input.texts,
    sensitivity: settings.sensitivity,
    foreign: input.foreign,
    trustedHosts: input.trustedHosts,
  })
  if (v.verdict === 'clean') return null
  return { category: v.category, signals: v.signals.slice(0, 5) }
}
