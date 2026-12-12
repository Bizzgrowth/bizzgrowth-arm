import { createHash } from 'node:crypto'
import type { AssistantVoiceConfig } from '@inmobiliaria/contracts'

/*
 * Reglas de la voz del Empleado IA (puras, sin red ni base de datos).
 *
 * Seguridad y costo: lo que lleve listas, enlaces, correos, direcciones, precios, números largos
 * (cédulas, teléfonos), horas o datos de cita va SIEMPRE por texto: un audio no se puede copiar,
 * se oye mal y la lectura de cifras por voz sintética es poco fiable. Del mensaje se separan las
 * frases «conversacionales» (van en el audio, hasta `max_chars`) de las sensibles y de lo que
 * sobre (van en un texto aparte, en su orden).
 */

const URL_RE = /(https?:\/\/|www\.|\b[\w-]+\.(com|co|net|org|info|app|io)\b|@\w+\.\w+)/i
const BULLET_RE = /^\s*([-*•▪●✅📍🏠]|\d{1,2}[.)])\s+/u
const MONEY_RE =
  /(\$|\b(cop|usd|eur)\b|\bmillon(es)?\b|\bmil\s+pesos\b|\bpesos\b|\bcanon\b|\badministraci[oó]n\b.*\d)/i
const LONG_NUMBER_RE = /\d[\d.,\s]{2,}\d|\d{3,}/
const TIME_RE = /\b\d{1,2}\s*(:|h\b|am\b|pm\b|a\.m|p\.m)|\b\d{1,2}\s*de\s*\w+/i
const ADDRESS_RE =
  /\b(calle|carrera|cra|cr|kr|cl|diagonal|diag|transversal|trans|avenida|av|autopista|km|direcci[oó]n|barrio|conjunto|torre|apto|apartamento\s+\d|casa\s+\d|manzana|mz)\b[^.!?\n]*\d/i
const ID_RE =
  /\b(c[eé]dula|c\.?c\.?|nit|pasaporte|documento de identidad|n[uú]mero de documento)\b/i
const APPOINTMENT_RE =
  /\b(cita|visita|agend[ao]d[ao]?)\b[^.!?\n]*\b(lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo|ma[nñ]ana|hoy|\d)/i

export function isSensitive(sentence: string): boolean {
  return (
    URL_RE.test(sentence) ||
    BULLET_RE.test(sentence) ||
    MONEY_RE.test(sentence) ||
    LONG_NUMBER_RE.test(sentence) ||
    TIME_RE.test(sentence) ||
    ADDRESS_RE.test(sentence) ||
    ID_RE.test(sentence) ||
    APPOINTMENT_RE.test(sentence)
  )
}

/** Frases del mensaje en su orden (un salto de línea o un punto final separan frases). */
export function sentencesOf(text: string): string[] {
  return text
    .split(/\n+/)
    .flatMap((line) => line.trim().split(/(?<=[.!?…])\s+/u))
    .map((s) => s.trim())
    .filter(Boolean)
}

export interface VoiceSplit {
  /** Lo que dice el audio (vacío = no hay audio). */
  spoken: string
  /** Lo que va en texto aparte (listas, enlaces, precios, o lo que no cupo). */
  rest: string
}

/** Quita el formato de WhatsApp (negritas, cursivas) y emojis que la voz leería mal. */
export function speakable(text: string): string {
  return text
    .replace(/[*_~`]/g, '')
    .replace(/\p{Extended_Pictographic}️?/gu, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

export function splitForVoice(text: string, maxChars: number): VoiceSplit {
  const spoken: string[] = []
  const rest: string[] = []
  let used = 0
  let full = false
  for (const s of sentencesOf(text)) {
    const clean = speakable(s)
    const fits = used + clean.length + (spoken.length ? 1 : 0) <= maxChars
    if (isSensitive(s) || !clean || full || !fits) {
      if (!isSensitive(s) && clean && !fits) full = true
      rest.push(s)
      continue
    }
    spoken.push(clean)
    used += clean.length + (spoken.length > 1 ? 1 : 0)
  }
  return { spoken: spoken.join(' '), rest: rest.join('\n') }
}

/** Número 0–99 estable por turno (no cambia si el turno se reintenta). */
export function rollOf(seed: string): number {
  return createHash('sha256').update(seed).digest().readUInt32BE(0) % 100
}

export interface TriggerInput {
  /** El último mensaje del cliente fue un audio / nota de voz. */
  inboundAudio: boolean
  /** Número 0–99 del turno (`rollOf`). */
  roll: number
  /** Prueba del panel: habla aunque no toque. */
  force?: boolean
}

/** ¿Este turno se responde con voz? (sin mirar todavía qué parte del texto se puede hablar). */
export function shouldSpeak(config: AssistantVoiceConfig, t: TriggerInput): boolean {
  if (!config.enabled || config.voices.length === 0) return false
  if (t.force) return true
  switch (config.trigger) {
    case 'off':
      return false
    case 'on_audio':
      return t.inboundAudio
    case 'percent':
      return t.roll < config.percent
    case 'always':
      return true
  }
}
