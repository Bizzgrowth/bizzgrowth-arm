import {
  type AssistantNodes,
  SPAM_DEFAULTS,
  type SpamCategory,
  type SpamSensitivity,
} from '@inmobiliaria/contracts'
import { analyzeText, intentOf, type SpamSignal } from './signals'

/*
 * Clasificador de spam en TRES bandas (como los prefiltros de moderación de mensajería:
 * «spam / dudoso → a la IA / limpio»):
 *  - `spam`: señales fuertes (enlace acortado o sospechoso, premio, phishing, cadena, empleo…)
 *    que superan el umbral de la sensibilidad y NINGÚN interés inmobiliario → no se gasta el
 *    turno de la IA: se marca y se deja de responder;
 *  - `suspect`: algunas señales → el turno corre con la pista y la IA decide con `marcar_spam`
 *    (o responde corto y neutral, redirigiendo a lo inmobiliario);
 *  - `clean`: lo demás, y SIEMPRE que haya interés inmobiliario claro (veto) o sea un cliente
 *    conocido (citas, estado avanzado, «No es spam» de una persona).
 * Falso positivo = venta perdida: ante la duda gana `clean`/`suspect`, nunca `spam`.
 */

export interface SpamSettings {
  enabled: boolean
  sensitivity: SpamSensitivity
}

type SpamFields = Pick<AssistantNodes['rules'], keyof typeof SPAM_DEFAULTS>

/** Ajustes del nodo «Reglas y límites» publicado (campos ausentes → por defecto). */
export function spamSettingsOf(rules: Partial<SpamFields> = {}): SpamSettings {
  const v = { ...SPAM_DEFAULTS, ...rules }
  return { enabled: v.spam_protection, sensitivity: v.spam_sensitivity }
}

/** `mark`: puntaje para marcar sin la IA; `hint`: para avisarle a la IA que lo dude. */
export const SPAM_THRESHOLDS: Readonly<Record<SpamSensitivity, { mark: number; hint: number }>> = {
  low: { mark: 7, hint: 3 },
  medium: { mark: 5, hint: 2 },
  high: { mark: 4, hint: 2 },
}

/** Interés inmobiliario desde el que nadie (ni la IA) puede marcar spam. */
export const INTENT_VETO = 2

export interface SpamInput {
  /** Lo que escribió el cliente y aún no se responde (lo que se evalúa). */
  pending: string[]
  /** Sus mensajes recientes (incluye `pending`): un interés anterior también veta. */
  history?: string[]
  sensitivity: SpamSensitivity
  /** Número fuera de Colombia: suma 1 solo si ya hay otras señales. */
  foreign?: boolean
  /** Cliente conocido (citas, estado avanzado o «No es spam» de una persona): nunca spam. */
  knownClient?: boolean
  /** Dominios propios (portal de la inmobiliaria): sus enlaces no suman. */
  trustedHosts?: readonly string[]
}

export interface SpamVerdict {
  verdict: 'spam' | 'suspect' | 'clean'
  score: number
  intent: number
  category: SpamCategory
  /** Por qué, en lenguaje simple, para la nota del equipo. */
  detail: string
  /** Etiquetas de las señales (pista para la IA y monitor). */
  signals: string[]
}

const CLEAN = (intent: number): SpamVerdict => ({
  verdict: 'clean',
  score: 0,
  intent,
  category: 'other',
  detail: '',
  signals: [],
})

/** En empate gana la más específica («reenvía o tu cuenta se desactiva» es una cadena). */
const CATEGORY_PRIORITY: readonly SpamCategory[] = [
  'chain',
  'job_offer',
  'survey',
  'company_bot',
  'broadcast',
  'phishing',
  'scam',
  'promotion',
  'other',
]

function categoryOf(signals: SpamSignal[]): SpamCategory {
  const total = new Map<SpamCategory, number>()
  for (const s of signals) {
    if (s.category === 'link' || s.category === 'shape') continue
    total.set(s.category, (total.get(s.category) ?? 0) + s.weight)
  }
  const top = [...total].sort(
    (a, b) => b[1] - a[1] || CATEGORY_PRIORITY.indexOf(a[0]) - CATEGORY_PRIORITY.indexOf(b[0]),
  )[0]
  if (top) return top[0]
  return signals.some((s) => s.label.includes('sospechoso')) ? 'phishing' : 'other'
}

export function detailOf(signals: SpamSignal[]): string {
  const labels = [...signals].sort((a, b) => b.weight - a.weight).map((s) => s.label)
  return [...new Set(labels)].slice(0, 3).join(', ')
}

export function classifySpam(input: SpamInput): SpamVerdict {
  const text = input.pending.join('\n').trim()
  const history = [...(input.history ?? []), ...input.pending].join('\n')
  const intent = intentOf(history).intent
  if (!text || input.knownClient || intent >= INTENT_VETO) return CLEAN(intent)
  const a = analyzeText(text, input.trustedHosts)
  const signals = [...a.signals]
  let score = a.score
  if (input.foreign && score >= 2) {
    signals.push({ category: 'shape', weight: 1, label: 'número extranjero' })
    score += 1
  }
  const t = SPAM_THRESHOLDS[input.sensitivity]
  const categories = new Set(signals.filter((s) => s.category !== 'shape').map((s) => s.category))
    .size
  const strong = signals.some((s) => s.weight >= 3) || categories >= 2
  const verdict =
    score >= t.mark && strong && intent < INTENT_VETO
      ? 'spam'
      : score >= t.hint
        ? 'suspect'
        : 'clean'
  return {
    verdict,
    score,
    intent,
    category: categoryOf(signals),
    detail: detailOf(signals),
    signals: signals.map((s) => s.label),
  }
}
