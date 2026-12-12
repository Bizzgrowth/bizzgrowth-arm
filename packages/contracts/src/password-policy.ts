/*
 * Política de contraseñas (OWASP ASVS 5.0 V6.2, NIST SP 800-63B):
 *  - Mínimo 12 caracteres y máximo 128 (≥ 64 exigido por ASVS); se cuentan puntos de código
 *    Unicode, se permiten espacios, emojis y cualquier carácter imprimible; nunca se trunca.
 *  - SIN reglas de composición obligatorias (mayúsculas, números, símbolos).
 *  - Se rechazan contraseñas repetitivas, secuencias de teclado/abecedario, las que contienen
 *    datos del propio usuario (correo, nombre, inmobiliaria) o el nombre del servicio y las
 *    comunes/filtradas (la lista de 100 000 la aplica la API: `apps/api/src/auth/password-policy.ts`).
 * La web usa estas mismas reglas para el medidor de fortaleza; la API es la autoridad.
 */

export const PASSWORD_MIN_LENGTH = 12
export const PASSWORD_MAX_LENGTH = 128

export type PasswordIssue =
  | 'too_short'
  | 'too_long'
  | 'blank'
  | 'repetitive'
  | 'sequence'
  | 'personal'
  | 'common'

export const PASSWORD_ISSUE_MESSAGES: Record<PasswordIssue, string> = {
  too_short: `Usa al menos ${PASSWORD_MIN_LENGTH} caracteres (una frase de varias palabras es ideal)`,
  too_long: `Máximo ${PASSWORD_MAX_LENGTH} caracteres`,
  blank: 'La contraseña no puede ser solo espacios',
  repetitive: 'Evita repetir los mismos caracteres o patrones',
  sequence: 'Evita secuencias como 123456 o qwerty',
  personal: 'No uses tu correo, tu nombre, el de tu inmobiliaria ni el del servicio',
  common: 'Esa contraseña es muy común o apareció en filtraciones. Elige otra',
}

/** Datos del contexto que no deben formar la contraseña (ASVS 6.2.11). */
export interface PasswordContext {
  email?: string | null
  name?: string | null
  tenantName?: string | null
}

/** Palabras del servicio que nunca deben ser la base de una contraseña. */
const SERVICE_WORDS = ['bizzgrowtharm', 'bizzgrowth', 'inmobiliaria', 'contrasena', 'password']

const SEQUENCES = [
  '01234567890123456789',
  'abcdefghijklmnopqrstuvwxyz',
  'qwertyuiopasdfghjklzxcvbnm',
  'qwertzuiopasdfghjklyxcvbnm',
  'azertyuiopqsdfghjklmwxcvbn',
  '1qaz2wsx3edc4rfv5tgb6yhn7ujm',
  'zaq1xsw2cde3vfr4bgt5nhy6mju7',
]

const LEET: Record<string, string> = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '8': 'b',
  '9': 'g',
  '@': 'a',
  $: 's',
  '!': 'i',
  '|': 'l',
  '+': 't',
}

/** Longitud en puntos de código (un emoji cuenta 1), tras normalizar NFKC. */
export function passwordLength(pw: string): number {
  return [...pw.normalize('NFKC')].length
}

const stripAccents = (s: string) => s.normalize('NFD').replace(/\p{M}+/gu, '')

/** Minúsculas, sin acentos y sin nada que no sea letra o número. */
function collapse(s: string): string {
  return stripAccents(s.normalize('NFKC').toLowerCase()).replace(/[^\p{L}\p{N}]+/gu, '')
}

function deleet(s: string): string {
  return [...s].map((ch) => LEET[ch] ?? ch).join('')
}

/**
 * Formas de la contraseña que se buscan en la lista de comunes: tal cual (minúsculas), sin
 * números/símbolos al inicio o al final ("Superman2024!" → "superman"), sin "leet"
 * ("p@ssw0rd" → "password") y sin separadores.
 */
export function passwordVariants(pw: string): string[] {
  const lower = stripAccents(pw.normalize('NFKC').toLowerCase())
  const core = lower.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '')
  const collapsed = collapse(pw)
  const out = new Set([lower, core, deleet(lower), deleet(core), collapsed, deleet(collapsed)])
  out.delete('')
  return [...out]
}

function isRepetitive(lower: string): boolean {
  if (new Set(lower).size < 4) return true
  return /^(.{1,16}?)\1+$/su.test(lower)
}

function isSequence(collapsed: string): boolean {
  if (collapsed.length < 8) return false
  return SEQUENCES.some((seq) => {
    const doubled = seq + seq
    const rev = [...doubled].reverse().join('')
    return doubled.includes(collapsed) || rev.includes(collapsed)
  })
}

function contextWords(ctx: PasswordContext): string[] {
  const words = new Set(SERVICE_WORDS)
  const local = ctx.email?.split('@')[0]
  for (const raw of [local, ctx.name, ctx.tenantName]) {
    if (!raw) continue
    const whole = collapse(raw)
    if (whole.length >= 4) words.add(whole)
    for (const part of raw.split(/[^\p{L}\p{N}]+/u)) {
      const w = collapse(part)
      if (w.length >= 4) words.add(w)
    }
  }
  return [...words]
}

/** La contraseña se apoya en un dato personal: lo contiene y el resto es corto (< 8). */
function isPersonal(pw: string, ctx: PasswordContext): boolean {
  const collapsed = deleet(collapse(pw))
  const plain = collapse(pw)
  return contextWords(ctx).some((w) =>
    [plain, collapsed].some((v) => v.includes(w) && v.replace(w, '').length < 8),
  )
}

/**
 * Reglas locales (sin la lista de comunes). Devuelve el primer problema o `null`.
 * La lista de 100 000 contraseñas comunes la añade la API.
 */
export function checkPasswordRules(
  pw: string,
  ctx: PasswordContext = {},
): Exclude<PasswordIssue, 'common'> | null {
  const len = passwordLength(pw)
  if (len < PASSWORD_MIN_LENGTH) return 'too_short'
  if (len > PASSWORD_MAX_LENGTH) return 'too_long'
  if (pw.trim() === '') return 'blank'
  const lower = stripAccents(pw.normalize('NFKC').toLowerCase())
  if (isRepetitive(lower)) return 'repetitive'
  if (isSequence(collapse(pw))) return 'sequence'
  if (isPersonal(pw, ctx)) return 'personal'
  return null
}

export type PasswordScore = 0 | 1 | 2 | 3 | 4

export const PASSWORD_SCORE_LABELS = ['Muy débil', 'Débil', 'Aceptable', 'Buena', 'Excelente']

/**
 * Estimación de fortaleza para el medidor (0–4). No es la validación: la API decide.
 * Entropía aproximada por clases de caracteres, penalizando problemas de las reglas.
 */
export function estimatePasswordStrength(pw: string, ctx: PasswordContext = {}): PasswordScore {
  if (!pw) return 0
  const len = passwordLength(pw)
  if (len < 8) return 0
  if (len < PASSWORD_MIN_LENGTH) return 1
  if (checkPasswordRules(pw, ctx)) return 1
  let pool = 0
  if (/\p{Ll}/u.test(pw)) pool += 26
  if (/\p{Lu}/u.test(pw)) pool += 26
  if (/\p{N}/u.test(pw)) pool += 10
  if (/[ ]/.test(pw)) pool += 1
  if (/[^\p{L}\p{N} ]/u.test(pw)) pool += 33
  // Repeticiones consecutivas aportan poco: se descuentan de la longitud efectiva.
  const effective = len - (pw.match(/(.)\1+/gu)?.join('').length ?? 0) / 2
  const bits = effective * Math.log2(Math.max(pool, 2))
  if (bits < 50) return 2
  if (bits < 70) return 3
  return 4
}
