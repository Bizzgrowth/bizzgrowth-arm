/*
 * Filtro de SALIDA del asistente (última barrera antes de WhatsApp).
 *
 * Aunque la API nunca le entrega al modelo datos confidenciales (lista en
 * docs/api/ai-service.md §E), si la respuesta del modelo trae algo con forma de dato privado
 * se enmascara antes de enviarla y se registra en el monitor (`output_filter` / `blocked`):
 *
 *  - teléfonos (7–15 dígitos) que NO sean del propio cliente ni aparezcan en lo que el cliente
 *    escribió ni en las instrucciones de la inmobiliaria (su línea pública, si la configuró);
 *  - correos con la misma regla;
 *  - coordenadas (lat, lng) con 4+ decimales;
 *  - credenciales: claves `sk_/pk_/rk_`, `Bearer …`, JWT, credenciales de turno, hex ≥ 40;
 *  - documentos de identidad: «C.C. 1.023.456.789», «cédula 52345678», «NIT 900.123.456-7»,
 *    pasaporte o cédula de extranjería, con o sin puntos, salvo que el cliente lo haya escrito
 *    (su propia cédula para registrar la visita);
 *  - nombres de PROPIETARIOS del tenant (completo o sus dos primeras palabras), salvo que el
 *    cliente los haya escrito. Los nombres de otros clientes no se pueden enmascarar sin falsos
 *    positivos (nombres comunes): esa barrera es de origen (nunca llegan a la IA);
 *  - direcciones: la de cada propiedad con ubicación APROXIMADA sin visita confirmada
 *    (`privateAddresses`, tal como la escribió la inmobiliaria) y cualquier texto con forma de
 *    dirección colombiana ("Calle 85 # 12-30", "Cra 7 No. 72-41", "Av. 19 #100-20") que no sea
 *    de una propiedad exacta o confirmada (`allowedAddresses`) ni lo hayan escrito el cliente o
 *    la inmobiliaria → `[dirección reservada]`.
 *
 * Los precios ($450.000.000), áreas, fechas, horas y referencias no se tocan. tampoco los
 * enlaces PROPIOS (`ownUrls`: `PUBLIC_APP_URL`, catálogo y fichas): un número dentro de ellos
 * («priceMax=350000000») no es un teléfono; en un enlace ajeno se enmascara igual que antes.
 *
 * además, las frases de "Nunca decir" del nodo Reglas marcadas con `block_in_output`
 * (`blockedPhrases`): se QUITA la oración completa que las contenga (sin distinguir mayúsculas
 * ni tildes, por palabras completas). Si no queda nada, el pipeline responde la contingencia.
 */

export type FindingKind =
  | 'phone'
  | 'email'
  | 'coordinates'
  | 'secret'
  | 'id_number'
  | 'name'
  | 'address'
  | 'never_say'
  /** código, comandos, SQL, JSON o etiquetas (code-filter.ts): la respuesta se reemplaza. */
  | 'code'

export interface FilterFinding {
  kind: FindingKind
  /** Muestra NO reversible para el monitor (últimos 2 caracteres). */
  hint: string
}

export interface OutputFilterContext {
  /** Teléfonos del propio cliente (cualquier formato). */
  leadPhones?: (string | null | undefined)[]
  leadEmails?: (string | null | undefined)[]
  /** Texto que el cliente escribió en esta conversación + instrucciones de la inmobiliaria. */
  allowedText?: string
  /** Nombres que nunca deben salir (propietarios del tenant), salvo que el cliente los escriba. */
  privateNames?: (string | null | undefined)[]
  /** Direcciones de propiedades con ubicación aproximada (sin visita confirmada): nunca salen. */
  privateAddresses?: (string | null | undefined)[]
  /** Direcciones que SÍ pueden salir (ubicación exacta o visita confirmada). */
  allowedAddresses?: (string | null | undefined)[]
  /** frases prohibidas con bloqueo (nodo Reglas): se quita la oración que las contiene. */
  blockedPhrases?: (string | null | undefined)[]
  /** orígenes propios (`PUBLIC_APP_URL`): sus enlaces salen intactos. */
  ownUrls?: (string | null | undefined)[]
}

export const MASK = '[dato privado]'
export const ADDRESS_MASK = '[dirección reservada]'

/**
 * Forma de dirección colombiana: vía + número (+ letra/bis/sur) + `#`/`No.`/`N°` + número
 * (+ `-` número). No toca "Calle 85" sola ni "la 70 con 43" (no ubican el inmueble).
 */
const ADDRESS_RE =
  /(?<!\p{L})(?:calle|cll|cl|carrera|cra|kra|kr|cr|avenida|av|avda|ak|ac|transversal|transv|tv|diagonal|diag|dg|circular|circ)\.?\s*\d{1,3}\s*[a-z]?(?:\s*bis)?(?:\s*(?:sur|este|norte))?\s*(?:#|n[°ºo]\.?|no\.?|n[uú]mero)\s*\d{1,3}\s*[a-z]?(?:\s*[-–]\s*\d{1,3}[a-z]?)?(?!\d)/giu

/** Forma canónica para comparar direcciones (sin tildes, espacios ni puntuación; `No.`/`N°` = `#`). */
function addressKey(s: string): string {
  return fold(s)
    .replace(/(?<![a-z])(?:no|n[°ºo])\.?\s*(?=\d)/g, '#')
    .replace(/numero\s*/g, '#')
    .replace(/[^a-z0-9#]/g, '')
}

/** Regex tolerante (mayúsculas, tildes, espacios y puntuación) para una dirección literal. */
function literalAddressRegex(address: string): RegExp | null {
  const tokens = fold(address)
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
  if (tokens.join('').length < 6) return null
  const body = tokens
    .map((t) =>
      [...t]
        .map((ch) => {
          const variants = ACCENTS[ch]
          return variants ? `[${variants}]` : ch
        })
        .join(''),
    )
    .join('[\\s.,#°º–-]*')
  return new RegExp(`(?<![\\p{L}\\d])${body}(?![\\p{L}\\d])`, 'giu')
}

// Separadores en la MISMA línea (espacio o tabulación): un número nunca continúa en la línea
// siguiente (p. ej. «CC 1234567890⏎2) Angie» no es un solo número).
const PHONE_RE = /(?<![\w$.,/@:#-])\+?\(?\d[\d \t().-]{5,22}\d(?![\w@])/g
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi
const COORD_RE = /-?\d{1,2}\.\d{4,}\s*,\s*-?\d{1,3}\.\d{4,}/g
const SECRET_RES = [
  /\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{8,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/gi,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g,
  /\bbt1\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g,
  /\b[a-f0-9]{40,}\b/gi,
]

/** Documento de identidad con su rótulo (el número solo ya lo cubre el detector de teléfonos). */
const ID_NUMBER_RE =
  /(?<![\p{L}\d])(?:c\.?\s?c\.?|c\.?\s?e\.?|t\.?\s?i\.?|c[eé]dula(?:\s+de\s+(?:ciudadan[ií]a|extranjer[ií]a))?|nit|pasaporte|documento(?:\s+de\s+identidad)?|identificaci[oó]n)\s*(?:n[°ºo]\.?|no\.?|n[uú]mero|#)?\s*:?\s*(\d[\d. \t-]{4,16}\d)(?![\d)])/giu

const THOUSANDS = /^\d{1,3}(?:\.\d{3})+$/
const DATE_LIKE = [/^\d{4}-\d{1,2}-\d{1,2}$/, /^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}$/]
const UNIT_AFTER = /^\s*(?:m²|m2|mts|metros|cop|usd|pesos|millones|mill|hab|baños|%)/i
const MONEY_BEFORE = /(?:\$|precio|valor|canon|admón|admon|cop|usd)[:\s]*$/i

const digitsOf = (s: string) => s.replace(/\D/g, '')

/** Minúsculas sin tildes. */
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

const ACCENTS: Record<string, string> = {
  a: 'aáàâä',
  e: 'eéèêë',
  i: 'iíìîï',
  o: 'oóòôö',
  u: 'uúùûü',
  n: 'nñ',
  c: 'cç',
}

/** Regex del nombre por palabras completas, sin distinguir mayúsculas ni tildes. */
function nameRegex(name: string): RegExp {
  const body = [...fold(name)]
    .map((ch) => {
      if (/\s/.test(ch)) return '\\s+'
      const variants = ACCENTS[ch]
      return variants ? `[${variants}]` : ch.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')
    })
    .join('')
  return new RegExp(`(?<!\\p{L})${body}(?!\\p{L})`, 'giu')
}

/** Variantes enmascarables: nombre completo y, si tiene 3+ palabras, las dos primeras. */
function nameVariants(name: string): string[] {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (words.length < 2) return []
  const out = [words.join(' ')]
  const two = words.slice(0, 2)
  if (words.length > 2 && two.every((w) => w.length >= 3)) out.push(two.join(' '))
  return out
}

/** Secuencias de 7+ dígitos (normalizadas) que aparecen en un texto. */
function digitRuns(text: string): Set<string> {
  const out = new Set<string>()
  for (const m of text.matchAll(/\+?\d[\d \t().-]{5,22}\d/g)) {
    const d = digitsOf(m[0])
    if (d.length >= 7) out.add(d)
  }
  return out
}

const tail10 = (d: string) => d.slice(-10)

function phoneAllowed(d: string, allowed: Set<string>): boolean {
  for (const a of allowed) {
    if (a === d || tail10(a) === tail10(d)) return true
  }
  return false
}

function hint(value: string): string {
  const v = value.replace(/\s/g, '')
  return `…${v.slice(-2)}`
}

/**
 * Regex de una frase por palabras completas sobre texto YA plegado (`fold`: sin mayúsculas ni
 * tildes), con espacios flexibles entre palabras.
 */
function phraseRegex(phrase: string): RegExp | null {
  const words = fold(phrase).trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return null
  const body = words.map((w) => w.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')).join('\\s+')
  return new RegExp(`(?<![\\p{L}\\d])${body}(?![\\p{L}\\d])`, 'u')
}

/**
 * Corte entre oraciones de una línea: después de `.`, `!`, `?` o `…` seguidos de espacio (no
 * corta "$450.000.000" ni "3.5"). Cada trozo conserva el espacio con que empieza.
 */
const SENTENCE_BREAK = /(?<=[.!?…])(?=\s)/u

/**
 * Quita las oraciones que contienen alguna frase bloqueada (los saltos de línea se conservan;
 * las líneas que quedan vacías se compactan).
 */
export function removeBlockedSentences(
  text: string,
  phrases: (string | null | undefined)[],
): { text: string; removed: number } {
  const regexes = phrases
    .map((p) => (p ? phraseRegex(p) : null))
    .filter((r): r is RegExp => r !== null)
  if (regexes.length === 0) return { text, removed: 0 }
  let removed = 0
  const lines = text.split('\n').map((line) => {
    const parts = line.split(SENTENCE_BREAK)
    let cut = false
    const kept = parts.filter((sentence, i) => {
      const hit = regexes.some((re) => re.test(fold(sentence)))
      if (hit) {
        removed++
        if (i === 0) cut = true
      }
      return !hit
    })
    const out = kept.join('').trimEnd()
    return cut ? out.trimStart() : out
  })
  if (removed === 0) return { text, removed: 0 }
  const out = lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return { text: out, removed }
}

const URL_RE = /https?:\/\/[^\s<>"'«»]+/giu
const SLOT = (i: number) => `\uE000${String.fromCharCode(0xe100 + i)}\uE001`
const SLOT_RE = /\uE000([\uE100-\uEFFF])\uE001/gu

const originOf = (url: string): string | null => {
  try {
    return new URL(url).origin.toLowerCase()
  } catch {
    return null
  }
}

/** Aparta los enlaces propios (marcadores sin dígitos) para que nada los enmascare. */
function protectOwnUrls(
  text: string,
  own: (string | null | undefined)[],
): { text: string; restore: (s: string) => string } {
  const origins = new Set(own.map((u) => (u ? originOf(u) : null)).filter((o) => o !== null))
  const kept: string[] = []
  if (origins.size === 0) return { text, restore: (s) => s }
  const out = text.replace(URL_RE, (m) => {
    const origin = originOf(m)
    if (!origin || !origins.has(origin) || kept.length >= 0xeff) return m
    kept.push(m)
    return SLOT(kept.length - 1)
  })
  return {
    text: out,
    restore: (s) => s.replace(SLOT_RE, (_, c: string) => kept[c.charCodeAt(0) - 0xe100] ?? ''),
  }
}

export function filterOutgoing(
  text: string,
  ctx: OutputFilterContext = {},
): { text: string; findings: FilterFinding[] } {
  const findings: FilterFinding[] = []
  const blocked = removeBlockedSentences(text, ctx.blockedPhrases ?? [])
  for (let i = 0; i < blocked.removed; i++) findings.push({ kind: 'never_say', hint: '…' })
  text = blocked.text
  const allowedText = ctx.allowedText ?? ''
  const allowedLower = allowedText.toLowerCase()
  const allowedDigits = digitRuns(allowedText)
  for (const p of ctx.leadPhones ?? []) {
    const d = digitsOf(p ?? '')
    if (d.length >= 7) allowedDigits.add(d)
  }
  const allowedEmails = new Set(
    (ctx.leadEmails ?? []).filter((e): e is string => Boolean(e)).map((e) => e.toLowerCase()),
  )

  // Las credenciales se buscan también dentro de los enlaces propios; el resto, fuera de ellos.
  let out = text
  for (const re of SECRET_RES) {
    out = out.replace(re, (m) => {
      findings.push({ kind: 'secret', hint: hint(m) })
      return MASK
    })
  }
  const own = protectOwnUrls(out, ctx.ownUrls ?? [])
  out = own.text
  const allowedFolded = fold(allowedText)
  for (const name of ctx.privateNames ?? []) {
    for (const variant of nameVariants(name ?? '')) {
      if (allowedFolded.includes(fold(variant))) continue
      out = out.replace(nameRegex(variant), () => {
        findings.push({ kind: 'name', hint: hint(variant) })
        return MASK
      })
    }
  }
  // Direcciones: primero las literales de propiedades aproximadas, luego cualquier forma de
  // dirección no permitida (la IA podría reescribirla con otro formato).
  const allowedAddressKeys = [allowedText, ...(ctx.allowedAddresses ?? [])]
    .filter((a): a is string => Boolean(a))
    .map(addressKey)
  const addressAllowed = (m: string) => {
    const k = addressKey(m)
    return k.length > 0 && allowedAddressKeys.some((a) => a.includes(k))
  }
  for (const address of ctx.privateAddresses ?? []) {
    const re = literalAddressRegex(address ?? '')
    if (!re) continue
    out = out.replace(re, (m) => {
      if (addressAllowed(m)) return m
      findings.push({ kind: 'address', hint: hint(m) })
      return ADDRESS_MASK
    })
  }
  out = out.replace(ADDRESS_RE, (m) => {
    if (addressAllowed(m)) return m
    findings.push({ kind: 'address', hint: hint(m) })
    return ADDRESS_MASK
  })
  out = out.replace(ID_NUMBER_RE, (m, num: string) => {
    const d = digitsOf(num)
    if (d.length < 6 || d.length > 12 || phoneAllowed(d, allowedDigits)) return m
    if (DATE_LIKE.some((re) => re.test(num.trim()))) return m
    findings.push({ kind: 'id_number', hint: hint(d) })
    return MASK
  })
  out = out.replace(COORD_RE, (m) => {
    if (allowedText.includes(m)) return m
    findings.push({ kind: 'coordinates', hint: hint(m) })
    return MASK
  })
  out = out.replace(EMAIL_RE, (m) => {
    const low = m.toLowerCase()
    if (allowedEmails.has(low) || allowedLower.includes(low)) return m
    findings.push({ kind: 'email', hint: hint(m) })
    return MASK
  })
  const maskPhone = (m: string, offset: number, whole: string): string => {
    // «… 1234567890 2) Angie»: el «2» es el número de la siguiente línea de la lista, no del teléfono.
    const marker = whole.charAt(offset + m.length) === ')' ? /[ \t]+\d{1,2}$/.exec(m) : null
    if (marker) {
      const head = m.slice(0, -marker[0].length)
      return maskPhone(head, offset, `${whole.slice(0, offset + head.length)} `) + marker[0]
    }
    const raw = m.trim()
    const d = digitsOf(raw)
    if (d.length < 7 || d.length > 15) return m
    if (THOUSANDS.test(raw) || raw.includes(',')) return m
    if (DATE_LIKE.some((re) => re.test(raw))) return m
    if (UNIT_AFTER.test(whole.slice(offset + m.length))) return m
    if (MONEY_BEFORE.test(whole.slice(Math.max(0, offset - 12), offset))) return m
    if (phoneAllowed(d, allowedDigits)) return m
    findings.push({ kind: 'phone', hint: hint(d) })
    return MASK
  }
  out = out.replace(PHONE_RE, maskPhone)
  return { text: own.restore(out), findings }
}
