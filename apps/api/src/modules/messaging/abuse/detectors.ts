import type { AssistantPauseReason } from '@inmobiliaria/contracts'
import { type AbuseSettings, DEFAULT_ABUSE_SETTINGS, ABUSE_SIGNALS as L } from './limits'
import { machineSignal } from './loop'
import { fingerprint, isGibberish, looksAutomated, normalize } from './text'

/*
 * Detectores deterministas del antiabuso (puros): reciben los mensajes recientes de UNA
 * conversación (cliente y asistente, en orden) y devuelven la primera señal clara o null. Se
 * evalúan ANTES de programar el turno de la IA: lo que detectan no gasta tokens.
 */

export interface AbuseMessage {
  role: 'user' | 'assistant'
  content: string
  createdAt: Date
  /** Adjunto (audio/imagen/video): su texto es una transcripción o descripción. */
  media: boolean
  /** Lo escribió una persona del equipo (panel o app del proveedor), no el asistente. */
  human: boolean
}

export interface AbuseDetection {
  reason: AssistantPauseReason
  /** Detector concreto (monitor y pruebas). */
  kind: string
  /** Por qué, en lenguaje simple, para la nota interna ("6 mensajes idénticos en 2 min"). */
  detail: string
  evidence: Record<string, number>
}

const MIN = 60_000
const minutesLabel = (ms: number) => {
  const m = Math.max(1, Math.round(ms / MIN))
  return m === 1 ? '1 min' : `${m} min`
}

const usersSince = (msgs: AbuseMessage[], from: number) =>
  msgs.filter((m) => m.role === 'user' && m.createdAt.getTime() >= from)

function flood(msgs: AbuseMessage[], now: number, cfg: AbuseSettings): AbuseDetection | null {
  for (const w of [cfg.flood.short, cfg.flood.long]) {
    const inWindow = usersSince(msgs, now - w.minutes * MIN)
    if (inWindow.length >= w.count) {
      const first = inWindow[0]?.createdAt.getTime() ?? now
      return {
        reason: 'flood',
        kind: 'flood',
        detail: `${inWindow.length} mensajes en ${minutesLabel(now - first)}`,
        evidence: { count: inWindow.length, minutes: w.minutes },
      }
    }
  }
  return null
}

function repeated(msgs: AbuseMessage[], now: number, cfg: AbuseSettings): AbuseDetection | null {
  const R = cfg.repeated
  const recent = usersSince(msgs, now - R.minutes * MIN).filter((m) => !m.media)
  const groups = new Map<string, AbuseMessage[]>()
  for (const m of recent) {
    const key = fingerprint(m.content)
    if (!key) continue
    groups.set(key, [...(groups.get(key) ?? []), m])
  }
  for (const [key, group] of groups) {
    const needed = key.length <= R.shortMaxChars ? R.shortCount : R.count
    if (group.length < needed) continue
    const span = now - (group[0]?.createdAt.getTime() ?? now)
    const exact = new Set(group.map((m) => normalize(m.content))).size === 1
    return {
      reason: 'repeated',
      kind: 'repeated',
      detail: `${group.length} mensajes ${exact ? 'idénticos' : 'casi idénticos'} en ${minutesLabel(span)}`,
      evidence: { count: group.length, minutes: R.minutes },
    }
  }
  return null
}

function gibberish(msgs: AbuseMessage[], now: number): AbuseDetection | null {
  const texts = usersSince(msgs, now - L.gibberish.minutes * MIN)
    .filter((m) => !m.media)
    .slice(-L.gibberish.of)
  const bad = texts.filter((m) => isGibberish(m.content)).length
  if (bad < L.gibberish.count) return null
  return {
    reason: 'gibberish',
    kind: 'gibberish',
    detail: `${bad} de los últimos ${texts.length} mensajes no se entienden (símbolos o letras al azar)`,
    evidence: { count: bad, of: texts.length },
  }
}

/** Pares (respuesta nuestra → mensaje del cliente que la sigue) en orden. */
function exchanges(msgs: AbuseMessage[]) {
  const out: { ours: AbuseMessage; theirs: AbuseMessage }[] = []
  for (let i = 1; i < msgs.length; i++) {
    const prev = msgs[i - 1]
    const cur = msgs[i]
    if (prev && cur && prev.role === 'assistant' && !prev.human && cur.role === 'user') {
      out.push({ ours: prev, theirs: cur })
    }
  }
  return out
}

const gapSeconds = (e: { ours: AbuseMessage; theirs: AbuseMessage }) =>
  (e.theirs.createdAt.getTime() - e.ours.createdAt.getTime()) / 1000

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? (s[mid] ?? 0) : ((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2
}

const bot = (kind: string, detail: string, evidence: Record<string, number>): AbuseDetection => ({
  reason: 'bot_detected',
  kind,
  detail,
  evidence,
})

function otherBot(msgs: AbuseMessage[], now: number): AbuseDetection | null {
  const users = usersSince(msgs, now - L.windowMinutes * MIN).filter((m) => !m.media)
  const pairs = exchanges(msgs.filter((m) => m.createdAt.getTime() >= now - L.windowMinutes * MIN))

  // Autorespondedor: firma de bot o menú numerado, al menos una vez DESPUÉS de una respuesta nuestra.
  const automated = users.filter((m) => looksAutomated(m.content))
  const afterOurs = pairs.filter((p) => looksAutomated(p.theirs.content)).length
  if (automated.length >= L.bot.autoReplies && afterOurs >= 1) {
    return bot(
      'auto_reply',
      `${automated.length} mensajes con forma de respuesta automática o menú numerado`,
      { count: automated.length },
    )
  }

  // El mismo texto ante respuestas nuestras distintas.
  const byAnswer = new Map<string, Set<string>>()
  for (const p of pairs) {
    const key = fingerprint(p.theirs.content)
    if (key.length < L.bot.sameAnswer.minChars) continue
    byAnswer.set(key, (byAnswer.get(key) ?? new Set()).add(normalize(p.ours.content)))
  }
  for (const answers of byAnswer.values()) {
    if (answers.size >= L.bot.sameAnswer.count) {
      return bot(
        'same_answer',
        `respondió ${answers.size} veces lo mismo a mensajes distintos del Empleado IA`,
        { count: answers.size },
      )
    }
  }

  // Respuestas largas en menos de 2 s.
  const instant = pairs.filter(
    (p) =>
      p.theirs.content.trim().length >= L.bot.instant.minChars &&
      gapSeconds(p) <= L.bot.instant.seconds,
  ).length
  if (instant >= L.bot.instant.count) {
    return bot(
      'instant',
      `${instant} respuestas largas en menos de ${L.bot.instant.seconds} s (nadie escribe tan rápido)`,
      { count: instant },
    )
  }

  // Bucle bot↔bot: muchas idas y vueltas casi instantáneas Y una señal de máquina en lo
  // que escribe el otro lado (`loop.ts`). La velocidad sola nunca pausa a una persona.
  const loopPairs = pairs.filter(
    (p) => p.theirs.createdAt.getTime() >= now - L.bot.loop.minutes * MIN && !p.theirs.media,
  )
  if (loopPairs.length >= L.bot.loop.exchanges) {
    const med = median(loopPairs.map(gapSeconds))
    const signal =
      med <= L.bot.loop.medianSeconds
        ? machineSignal(loopPairs.map((p) => ({ gap: gapSeconds(p), text: p.theirs.content })))
        : null
    if (signal) {
      return bot(
        'loop',
        `${loopPairs.length} idas y vueltas en ${L.bot.loop.minutes} min respondiendo en ~${Math.round(med)} s ${signal.label}: parece un bucle con un bot ajeno`,
        { count: loopPairs.length, medianSeconds: Math.round(med) },
      )
    }
  }
  return null
}

/**
 * Primera señal de abuso en la conversación (orden: otro bot, repetidos, sin sentido, ráfaga) o
 * null. `now` = fecha del mensaje recién guardado (mismo reloj que `created_at`). `cfg` = umbrales
 * editables del nodo Reglas (apagado → nunca detecta).
 */
export function detectAbuse(
  msgs: AbuseMessage[],
  now: Date,
  cfg: AbuseSettings = DEFAULT_ABUSE_SETTINGS,
): AbuseDetection | null {
  if (!cfg.enabled) return null
  const t = now.getTime()
  return otherBot(msgs, t) ?? repeated(msgs, t, cfg) ?? gibberish(msgs, t) ?? flood(msgs, t, cfg)
}
