import type { SpamCategory } from '@inmobiliaria/contracts'
import { normalize } from '../abuse/text'
import {
  ENGLISH_WORDS,
  INTENT_PATTERNS,
  RISKY_TLDS,
  SHORTENER_HOSTS,
  SPAM_PATTERNS,
  TRUSTED_HOSTS,
} from './patterns'

/*
 * Señales de spam e interés inmobiliario de UN texto (funciones puras, sin base). Las
 * suma y decide `classify.ts`. Barato: solo expresiones regulares sobre el texto normalizado.
 */

export interface SpamSignal {
  category: SpamCategory | 'link' | 'shape'
  weight: number
  label: string
}

export interface TextAnalysis {
  /** Suma de pesos (cada categoría topa en `CATEGORY_CAP`). */
  score: number
  signals: SpamSignal[]
  /** Interés inmobiliario (≥ 2 = claro: veta marcar spam). */
  intent: number
  intentLabels: string[]
}

/** Una categoría no suma más que esto (diez frases de «promoción» no valen por diez). */
const CATEGORY_CAP = 5

const URL_RE =
  /\b(?:https?:\/\/[^\s<>"']+|www\.[^\s<>"']+|(?:[a-z0-9-]+\.)+[a-z]{2,10}\/[^\s<>"']*|(?:[a-z0-9-]+\.)+(?:com|co|net|org|io|ly|gl|gd|at|me|to|cc|link|site|online|store|shop|live|info|biz|xyz|top|click|icu|vip|win|ru|cn|tk|ml|ga|cf|gq|sbs|cfd|buzz)\b)/gi
const IP_HOST = /^\d{1,3}(\.\d{1,3}){3}$/
const EMAIL_RE = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g

/** Frases de quien VENDE algo: sus menciones de inmuebles no cuentan como interés. */
const PITCH =
  /\b(ofrecemos|ofrezco|te ofrece|le ofrece|presentar(le|te|les)|nuestr[oa]s? (servicio|producto|empresa|agencia|plataforma|proyecto|solucion|equipo|portal)|para (tu|su) (negocio|empresa|inmobiliaria|marca)|(tus|sus) clientes|publica (tus|sus)|anuncia (tus|sus))\b/

export interface LinkInfo {
  host: string
  kind: 'shortener' | 'risky' | 'trusted' | 'unknown'
}

function hostOf(raw: string): string {
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `http://${raw}`
  try {
    return new URL(withScheme).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return ''
  }
}

const endsWith = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`)

/** Enlaces del texto y de qué tipo son. `trusted` = hosts propios de la inmobiliaria. */
export function linksOf(text: string, trusted: readonly string[] = []): LinkInfo[] {
  const out: LinkInfo[] = []
  // Un correo («ana@gmail.com») no es un enlace.
  for (const m of text.replace(EMAIL_RE, ' ').matchAll(URL_RE)) {
    const raw = m[0].replace(/[),.;:!?]+$/, '')
    const host = hostOf(raw)
    if (!host) continue
    const path = raw.toLowerCase()
    const isTrusted =
      [...TRUSTED_HOSTS, ...trusted].some((d) =>
        d.includes('/') ? path.includes(d) : endsWith(host, d),
      ) || path.includes('maps.app.goo.gl')
    const tld = host.split('.').at(-1) ?? ''
    const kind: LinkInfo['kind'] = isTrusted
      ? 'trusted'
      : SHORTENER_HOSTS.has(host)
        ? 'shortener'
        : IP_HOST.test(host) || RISKY_TLDS.has(tld)
          ? 'risky'
          : 'unknown'
    out.push({ host, kind })
  }
  return out
}

function linkSignals(links: LinkInfo[]): SpamSignal[] {
  const out: SpamSignal[] = []
  const short = links.find((l) => l.kind === 'shortener')
  if (short)
    out.push({
      category: 'link',
      weight: 3,
      label: `enlace acortado que esconde el destino (${short.host})`,
    })
  const risky = links.find((l) => l.kind === 'risky')
  if (risky)
    out.push({
      category: 'link',
      weight: 3,
      label: `enlace a un dominio sospechoso (${risky.host})`,
    })
  const unknown = links.filter((l) => l.kind === 'unknown')
  if (unknown.length && !short && !risky)
    out.push({ category: 'link', weight: 1, label: `enlace a otro sitio (${unknown[0]?.host})` })
  if (links.filter((l) => l.kind !== 'trusted').length >= 3)
    out.push({ category: 'link', weight: 1, label: 'varios enlaces' })
  return out
}

const LETTERS = /\p{L}/gu
const UPPER = /\p{Lu}/gu
const EMOJI = /\p{Extended_Pictographic}/gu

/** Forma de mensaje masivo: solo suma si ya hay otra señal (nunca decide sola). */
function shapeSignals(raw: string, norm: string): SpamSignal[] {
  const out: SpamSignal[] = []
  const words = norm.split(/[^a-z']+/).filter(Boolean)
  const english = words.filter((w) => ENGLISH_WORDS.has(w)).length
  if (words.length >= 6 && english / words.length >= 0.25)
    out.push({ category: 'shape', weight: 1, label: 'mensaje en inglés' })
  const letters = raw.match(LETTERS)?.length ?? 0
  const upper = raw.match(UPPER)?.length ?? 0
  if (letters >= 25 && upper / letters >= 0.6)
    out.push({ category: 'shape', weight: 1, label: 'todo en mayúsculas' })
  if ((raw.match(EMOJI)?.length ?? 0) >= 6)
    out.push({ category: 'shape', weight: 1, label: 'muchos emojis' })
  if (raw.length >= 350)
    out.push({ category: 'shape', weight: 1, label: 'texto largo de plantilla' })
  return out
}

/** Interés inmobiliario (las frases de quien vende algo no cuentan). */
export function intentOf(text: string): { intent: number; labels: string[] } {
  const sentences = normalize(text)
    .split(/(?<=[.?!\n])\s+|\n+/)
    .filter((s) => s && !PITCH.test(s))
  const body = sentences.join('\n')
  let intent = 0
  const labels: string[] = []
  let weak = false
  for (const it of INTENT_PATTERNS) {
    if (!it.re.test(body)) continue
    if (it.weight >= 2) {
      intent += it.weight
      labels.push(it.label)
    } else if (!weak) {
      // Los indicios suman a lo sumo 1 en total («habitaciones» + «arriendo» no hacen un cliente).
      weak = true
      intent += 1
      labels.push(it.label)
    }
  }
  return { intent, labels }
}

/** Señales de spam e interés de un texto. `trustedHosts` = dominios del portal propio. */
export function analyzeText(text: string, trustedHosts: readonly string[] = []): TextAnalysis {
  const norm = normalize(text)
  const byCategory = new Map<string, number>()
  const signals: SpamSignal[] = []
  for (const sp of SPAM_PATTERNS) {
    if (!sp.re.test(norm)) continue
    signals.push({ category: sp.category, weight: sp.weight, label: sp.label })
  }
  signals.push(...linkSignals(linksOf(text, trustedHosts)))
  let score = 0
  for (const s of signals) {
    const used = byCategory.get(s.category) ?? 0
    const add = Math.min(s.weight, CATEGORY_CAP - used)
    if (add <= 0) continue
    byCategory.set(s.category, used + add)
    score += add
  }
  // La forma (inglés, mayúsculas, emojis, largo) solo suma a lo que ya parece spam.
  if (score >= 2) {
    const shape = shapeSignals(text, norm).slice(0, 2)
    signals.push(...shape)
    score += shape.length
  }
  const { intent, labels } = intentOf(text)
  return { score, signals, intent, intentLabels: labels }
}
