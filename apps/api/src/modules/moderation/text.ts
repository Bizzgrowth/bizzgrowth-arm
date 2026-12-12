import type { ModerationFlag, ModerationSeverity } from '@inmobiliaria/contracts'

/*
 * Revisión automática del TEXTO de una propiedad, sin servicios externos:
 *  1. Términos obscenos, sexuales o de servicios sexuales en español (y algunos en inglés),
 *     resistentes a evasiones comunes: tildes, mayúsculas, números por letras (p0rn0, put4),
 *     letras separadas (p.o.r.n.o, p u t a), letras repetidas (puuuta) y asteriscos (p*ta).
 *  2. Coherencia básica de los datos: precio en 0 o absurdo, áreas imposibles, tipo de
 *     inmueble que contradice sus características o el título.
 * Gravedad: `block` = no se guarda (422, el formulario dice qué campo); `warning` = ALERTA: se
 * guarda y se publica igual (nada espera aprobación), la inmobiliaria ve el aviso con qué
 * hacer y la plataforma lo ve en su lista de alertas; `info` = consejo en el formulario.
 * Las listas son conservadoras a propósito: una palabra ambigua (perra, polvo, concha, coger,
 * "energía prepago", "siglo XX", "profesiones liberales") nunca bloquea; las dudosas (sexo,
 * desnudo, webcam, pendejo…) solo generan una alerta.
 */

export interface PropertyTextInput {
  title: string
  description?: string | null
  amenities?: readonly string[]
  propertyType: string
  operationType: string
  isForSale?: boolean
  isForRent?: boolean
  price: number
  rentPrice?: number | null
  currency?: string
  totalArea?: number | null
  builtArea?: number | null
  bedrooms?: number | null
  bathrooms?: number | null
  yearBuilt?: number | null
}

// ------------------------------------------------------------------ normalización

const LEET: Record<string, string> = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '@': 'a',
  $: 's',
}

/** Minúsculas sin tildes (ñ → n). */
export function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

/**
 * Texto comparable: sin tildes, números/símbolos por letras SOLO dentro de palabras con letras
 * (`80 m2` queda igual), letras separadas unidas (`p u t a`, `p.o.r.n.o`) y letras repetidas
 * reducidas a una (`puuuta`, `follar` → `folar`; los términos se reducen igual).
 */
export function normalizeForMatch(text: string): string {
  let s = fold(text)
    // Caracteres invisibles que se usan para partir palabras.
    .replace(/[\u200b-\u200f\u2060\ufeff\u00ad]/g, '')
  s = s.replace(/[a-z0-9@$]+/g, (tok) =>
    /[a-z]/.test(tok) && /[0-9@$]/.test(tok) ? tok.replace(/[0-9@$]/g, (c) => LEET[c] ?? c) : tok,
  )
  // Una palabra iniciada con @ o $ (@nal, $exo).
  s = s.replace(/(^|[^a-z0-9])[@$](?=[a-z])/g, (_m, pre: string) => `${pre}a`)
  // Letras sueltas separadas por espacios/puntos/guiones: tres o más seguidas se unen.
  s = s.replace(/\b[a-z](?:[\s._\-·*/]+[a-z]\b){2,}/g, (m) => m.replace(/[\s._\-·*/]+/g, ''))
  return collapse(s)
}

const collapse = (s: string) => s.replace(/([a-z])\1+/g, '$1')

// ------------------------------------------------------------------ términos

interface Term {
  /** Expresión sobre el texto normalizado (sin tildes, letras repetidas reducidas). */
  re: RegExp
  severity: Extract<ModerationSeverity, 'block' | 'warning'>
  label: string
}

/** Palabra completa (límites que no sean letras). Los patrones se escriben ya "reducidos". */
const word = (pattern: string) => new RegExp(`(?<![a-z])(?:${pattern})(?![a-z])`)

const BLOCK_TERMS: [string, string][] = [
  ['porno(?:s|grafi[ao]s?|grafic[oa]s?)?|porn', 'contenido pornográfico'],
  [
    'sexy|sex|servicios? sexual(?:es)?|encuentros? sexual(?:es)?|sexo (?:oral|anal|en vivo|gratis|pago)',
    'contenido sexual',
  ],
  [
    'escorts?|scorts?|dama de compania|prostitut[oa]s?|prostitucion|(?:chicas?|ninas?|damas?|modelos?) prepagos?|prepagos? (?:vip|disponibles?|universitarias?)',
    'servicios sexuales',
  ],
  ['onlyfans|only fans|camgirls?|chaturbate|pornhub|xvideos', 'servicios sexuales'],
  [
    'eroti[ck][oa]s?|erotismo|masajes? (?:eroti[ck]os?|sensuales?|con final feliz)',
    'contenido sexual',
  ],
  ['nudes|naked|desnudez|topless', 'desnudos'],
  [
    'put[ao]s?|putit[ao]s?|putona?s?|hijueputas?|hijoeputas?|jueputa|hijo de puta',
    'lenguaje obsceno',
  ],
  ['mierdas?|malparid[oa]s?|gonorreas?|cono de tu madre|verga|vergas', 'lenguaje obsceno'],
  [
    'culiar|culear|culeando|culiando|folar|foland[oa]|mamadas?|chupamela|mamamela',
    'lenguaje obsceno',
  ],
  ['pene|penes|vaginas?|tetas|tetonas?|nalgon[ao]s?|culon[ao]s?|culo|culos', 'contenido sexual'],
  ['pedofil[oa]s?|pedofilia|zoofilia|incesto', 'contenido ilegal'],
  ['fuck(?:ing)?|motherfucker|pusy|boobs|tits|blowjob|hentai|milf', 'lenguaje obsceno'],
  ['maricon(?:es)?|marikon', 'lenguaje ofensivo'],
]

const REVIEW_TERMS: [string, string][] = [
  [
    'marica|maricas|pendej[oa]s?|caraj[oa]|joder|jodid[oa]s?|cabron(?:es)?|zoras?|pija',
    'lenguaje ofensivo',
  ],
  ['sexo|sexual(?:es)?|desnud[oa]s?|webcams?', 'posible contenido sexual'],
  ['acompanantes?|compania femenina|final feliz|swingers?', 'posible servicio sexual'],
  ['chimba|chimbita|chimbos?', 'lenguaje vulgar'],
  ['shit|bitch|whore|slut|dick|cock', 'lenguaje obsceno'],
]

const compile = (list: [string, string][], severity: Term['severity']): Term[] =>
  list.map(([p, label]) => ({ re: word(collapse(fold(p))), severity, label }))

const TERMS: Term[] = [...compile(BLOCK_TERMS, 'block'), ...compile(REVIEW_TERMS, 'warning')]

/** Términos de una palabra censurada con asteriscos (`p*ta`, `m**rda`). */
function censoredMatches(raw: string): Term[] {
  const out: Term[] = []
  for (const tok of fold(raw).match(/[a-z]+[*#]+[a-z*#]*/g) ?? []) {
    const re = new RegExp(`^${tok.replace(/[*#]+/g, '[a-z]{1,2}')}$`)
    const candidates = ['puta', 'puto', 'putas', 'mierda', 'porno', 'verga', 'culo']
    if (candidates.some((c) => re.test(fold(c)))) {
      out.push({ re, severity: 'block', label: 'lenguaje obsceno' })
    }
  }
  return out
}

export interface TermHit {
  severity: Term['severity']
  label: string
}

/** Términos prohibidos o dudosos en un texto (el más grave primero). */
export function findTerms(text: string | null | undefined): TermHit[] {
  if (!text?.trim()) return []
  const norm = normalizeForMatch(text)
  const hits = new Map<string, TermHit>()
  // "xxx" se busca ANTES de reducir letras repetidas (reducido sería una "x" suelta).
  if (/(?<![a-z])x{3,}(?![a-z])/.test(fold(text))) {
    hits.set('block:contenido pornográfico', { severity: 'block', label: 'contenido pornográfico' })
  }
  for (const t of TERMS) {
    if (t.re.test(norm))
      hits.set(`${t.severity}:${t.label}`, { severity: t.severity, label: t.label })
  }
  for (const t of censoredMatches(text)) hits.set(`${t.severity}:${t.label}`, t)
  return [...hits.values()].sort((a, b) => rank(b.severity) - rank(a.severity))
}

// ------------------------------------------------------------------ coherencia

const TYPE_LABEL: Record<string, string> = {
  house: 'casa',
  apartment: 'apartamento',
  land: 'lote',
  commercial: 'local comercial',
  office: 'oficina',
  warehouse: 'bodega',
}

/** Palabras del título que indican un tipo de inmueble (sin tildes, minúsculas). */
const TITLE_TYPE_WORDS: [string, RegExp][] = [
  ['apartment', /\b(apartamentos?|aptos?|apartaestudios?|penthouse|duplex)\b/],
  ['house', /\b(casas?(?! (club|de huespedes))|chalet|cabanas?)\b/],
  ['land', /\b(lotes?|terrenos?)\b/],
  ['office', /\b(oficinas?|consultorios?)\b/],
  ['commercial', /\b(locales?(?! (al|cerca))|local comercial)\b/],
  ['warehouse', /\b(bodegas?)\b/],
]

/** Montos de referencia en COP (USD ≈ / 4000). Otras monedas: sin reglas de precio. */
const PRICE_LIMITS = {
  saleMin: 5_000_000,
  saleMax: 200_000_000_000,
  rentMin: 100_000,
  rentMax: 500_000_000,
}

function currencyFactor(currency: string | undefined): number | null {
  const c = (currency ?? 'COP').toUpperCase()
  if (c === 'COP') return 1
  if (c === 'USD') return 1 / 4000
  return null
}

const fmt = (n: number) => new Intl.NumberFormat('es-CO').format(n)

function coherenceFlags(p: PropertyTextInput, now: Date): ModerationFlag[] {
  const flags: ModerationFlag[] = []
  const add = (code: string, severity: ModerationSeverity, field: string | null, message: string) =>
    flags.push({ code, severity, field, message, source: 'rules' })

  // Precio.
  const factor = currencyFactor(p.currency)
  const forRent = p.operationType === 'rent' || p.isForRent === true
  const forSale = p.operationType === 'sale' || p.isForSale === true
  const rent = p.rentPrice ?? (p.operationType === 'rent' ? p.price : null)
  if (!(p.price > 0) && !(rent && rent > 0)) {
    add(
      'price_zero',
      'warning',
      'price',
      'El precio está en 0. Escribe el valor real del inmueble.',
    )
  } else if (factor !== null) {
    if (forSale && p.operationType === 'sale' && p.price > 0) {
      if (p.price < PRICE_LIMITS.saleMin * factor) {
        add(
          'price_too_low',
          'warning',
          'price',
          `El precio de venta parece muy bajo (${fmt(p.price)}). Si es un error, corrígelo.`,
        )
      } else if (p.price > PRICE_LIMITS.saleMax * factor) {
        add(
          'price_too_high',
          'warning',
          'price',
          `El precio de venta parece demasiado alto (${fmt(p.price)}). Si es un error, corrígelo.`,
        )
      }
    }
    if (forRent && rent && rent > 0) {
      if (rent < PRICE_LIMITS.rentMin * factor) {
        add(
          'rent_too_low',
          'warning',
          'rentPrice',
          `El canon de arriendo parece muy bajo (${fmt(rent)}). Si es un error, corrígelo.`,
        )
      } else if (rent > PRICE_LIMITS.rentMax * factor) {
        add(
          'rent_too_high',
          'warning',
          'rentPrice',
          `El canon de arriendo parece demasiado alto (${fmt(rent)}). Si es un error, corrígelo.`,
        )
      }
    }
  }

  // Áreas.
  const built = p.builtArea ?? null
  const total = p.totalArea ?? null
  const living = p.propertyType === 'house' || p.propertyType === 'apartment'
  const area = built ?? total
  if (living && area !== null && area > 0 && area < 10) {
    add(
      'area_too_small',
      'warning',
      built !== null ? 'builtArea' : 'totalArea',
      `El área (${fmt(area)} m²) es muy pequeña para una vivienda. Revisa si falta un dígito.`,
    )
  }
  if (p.propertyType === 'apartment' && area !== null && area > 5_000) {
    add(
      'area_too_large',
      'warning',
      'builtArea',
      `El área (${fmt(area)} m²) es muy grande para un apartamento. Revisa la cifra.`,
    )
  }
  if (p.propertyType !== 'land' && built !== null && built > 1_000_000) {
    add(
      'area_too_large',
      'warning',
      'builtArea',
      `El área construida (${fmt(built)} m²) parece un error. Revisa la cifra.`,
    )
  }
  if (built !== null && total !== null && total > 0 && built > total * 6) {
    add(
      'built_exceeds_total',
      'warning',
      'builtArea',
      'El área construida es mucho mayor que el área total. Revisa las dos cifras.',
    )
  }
  const bedrooms = p.bedrooms ?? 0
  if (living && area !== null && bedrooms > 0 && area / bedrooms < 6) {
    add(
      'area_per_bedroom',
      'warning',
      'bedrooms',
      `${bedrooms} habitaciones no caben en ${fmt(area)} m². Revisa el área o las habitaciones.`,
    )
  }
  if (living && bedrooms > 30) {
    add(
      'too_many_bedrooms',
      'warning',
      'bedrooms',
      `${bedrooms} habitaciones parece un error. Revisa la cifra.`,
    )
  }

  // Tipo contradictorio con las características.
  if (p.propertyType === 'land' && (bedrooms > 0 || (p.bathrooms ?? 0) > 0)) {
    add(
      'land_with_rooms',
      'warning',
      'propertyType',
      'Un lote no tiene habitaciones ni baños. Revisa el tipo de inmueble o quita esas cifras.',
    )
  }
  if (p.propertyType === 'warehouse' && bedrooms > 2) {
    add(
      'warehouse_with_rooms',
      'warning',
      'propertyType',
      'Una bodega con varias habitaciones parece un error. Revisa el tipo de inmueble.',
    )
  }

  // Título que nombra OTRO tipo de inmueble (solo si nombra uno solo).
  const title = fold(p.title)
  const named = TITLE_TYPE_WORDS.filter(([, re]) => re.test(title)).map(([t]) => t)
  if (named.length === 1 && named[0] !== p.propertyType) {
    const said = TYPE_LABEL[named[0] ?? ''] ?? named[0]
    add(
      'title_type_mismatch',
      'warning',
      'title',
      `El título habla de ${said} pero el tipo es ${TYPE_LABEL[p.propertyType] ?? p.propertyType}. Corrige el título o el tipo.`,
    )
  }

  // Año.
  if (p.yearBuilt && p.yearBuilt > now.getFullYear() + 5) {
    add(
      'year_future',
      'warning',
      'yearBuilt',
      `El año de construcción (${p.yearBuilt}) está en el futuro. Revisa la cifra.`,
    )
  }

  // Consejos de forma (no bloquean ni generan alerta).
  const desc = p.description?.trim() ?? ''
  const letters = desc.replace(/[^\p{L}]/gu, '')
  if (letters.length > 40 && letters === letters.toUpperCase()) {
    add(
      'description_caps',
      'info',
      'description',
      'Evita escribir la descripción en mayúsculas sostenidas',
    )
  }
  if (/([!?¡¿$*])\1{4,}/.test(`${p.title} ${desc}`)) {
    add('repeated_symbols', 'info', null, 'Evita repetir signos (!!!!!, $$$$$)')
  }
  return flags
}

// ------------------------------------------------------------------ resultado

const rank = (s: ModerationSeverity) => (s === 'block' ? 3 : s === 'warning' ? 2 : 1)

const FIELD_LABEL: Record<string, string> = {
  title: 'El título',
  description: 'La descripción',
  amenities: 'Las amenidades',
}

/** Hallazgos de la revisión automática de una propiedad (más graves primero). */
export function moderatePropertyText(p: PropertyTextInput, now = new Date()): ModerationFlag[] {
  const flags: ModerationFlag[] = []
  const fields: [string, string | null | undefined][] = [
    ['title', p.title],
    ['description', p.description],
    ['amenities', (p.amenities ?? []).join(' · ')],
  ]
  for (const [field, text] of fields) {
    for (const hit of findTerms(text)) {
      flags.push({
        code: hit.severity === 'block' ? 'obscene_text' : 'doubtful_text',
        severity: hit.severity,
        field,
        message:
          hit.severity === 'block'
            ? `${FIELD_LABEL[field]} contiene ${hit.label}: no se permite en el portal`
            : `${FIELD_LABEL[field]} podría contener ${hit.label}. Si es así, cámbialo; si no, ignora este aviso.`,
        source: 'rules',
      })
    }
  }
  flags.push(...coherenceFlags(p, now))
  return flags.sort((a, b) => rank(b.severity) - rank(a.severity))
}

/** Gravedad máxima (o null sin hallazgos). */
export function worstSeverity(flags: readonly ModerationFlag[]): ModerationSeverity | null {
  let worst: ModerationSeverity | null = null
  for (const f of flags) if (!worst || rank(f.severity) > rank(worst)) worst = f.severity
  return worst
}
