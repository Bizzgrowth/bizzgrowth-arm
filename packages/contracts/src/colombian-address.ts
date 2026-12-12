/*
 * Analizador de direcciones colombianas. Función pura, sin dependencias: la usa la API
 * (geocodificación por cruce de vías) y la web. Entiende la nomenclatura urbana:
 *
 *   Calle 7 #3A-2 a 3A-104, Chía     →  vía principal Calle 7, cruce Carrera 3A, placa 2–104 m
 *   Cra. 43A # 1 Sur-100               →  Carrera 43A con Calle 1 Sur, a 100 m
 *   Cl 26 Bis A Sur No. 12-30          →  Calle 26 Bis A Sur con Carrera 12
 *   Av. Boyacá # 50-20                 →  vía con nombre propio
 *
 * La placa "3A-2" se lee: la vía que cruza es la 3A y el inmueble queda a ~2 m de esa esquina
 * por la vía principal (los números crecen hacia la siguiente vía del mismo eje).
 */

import { placeParts } from './colombian-address-place'

export const VIA_TYPES = [
  'calle',
  'carrera',
  'avenida',
  'avenida_calle',
  'avenida_carrera',
  'diagonal',
  'transversal',
  'circular',
  'autopista',
] as const
export type ViaType = (typeof VIA_TYPES)[number]
export type Quadrant = 'sur' | 'norte' | 'este' | 'oeste'

export const VIA_TYPE_LABELS: Record<ViaType, string> = {
  calle: 'Calle',
  carrera: 'Carrera',
  avenida: 'Avenida',
  avenida_calle: 'Avenida Calle',
  avenida_carrera: 'Avenida Carrera',
  diagonal: 'Diagonal',
  transversal: 'Transversal',
  circular: 'Circular',
  autopista: 'Autopista',
}

/** Una vía: "Calle 26 Bis A Sur" → { type: 'calle', number: 26, bis: true, bisLetter: 'A', quadrant: 'sur' }. */
export interface ViaRef {
  type: ViaType
  number: number | null
  /** Letra pegada al número ("3A" → "A"; Medellín usa dobles: "32EE"). */
  letter: string | null
  bis: boolean
  bisLetter: string | null
  quadrant: Quadrant | null
  /** Vías sin número ("Avenida Boyacá", "Autopista Norte"): el nombre tal como se escribió. */
  name: string | null
  /** Forma normalizada, como se nombran en OpenStreetMap: "Calle 7", "Carrera 3A Este". */
  label: string
}

export interface CrossRef extends ViaRef {
  /** Tipos posibles de la vía que cruza, en orden (una Calle se cruza con Carrera o Transversal). */
  types: ViaType[]
}

export interface ColombianAddress {
  main: ViaRef
  /** null si solo se escribió la vía ("Calle 7, Chía"). */
  cross: CrossRef | null
  /** Metros aproximados desde la esquina (primer número de la placa). */
  distance: number | null
  /** Fin del rango "3A-2 a 3A-104" (104). */
  distanceEnd: number | null
  city: string | null
  state: string | null
  /** Apartamento, torre, edificio… (lo que no es vía ni ciudad). */
  complement: string | null
  /** "Calle 7 # 3A-2 a 3A-104". */
  normalized: string
  /** El tramo de la dirección exactamente como se escribió ("Calle 7 #3A-2 a 3A-104"). */
  raw: string
}

const ACCENTS: Record<string, string> = {
  á: 'a',
  é: 'e',
  í: 'i',
  ó: 'o',
  ú: 'u',
  ü: 'u',
  ñ: 'n',
  à: 'a',
  è: 'e',
  ì: 'i',
  ò: 'o',
  ù: 'u',
  '–': '-',
  '—': '-',
  '‐': '-',
  '‑': '-',
  '−': '-',
  º: '°',
}

/** Minúsculas sin tildes y con guiones normales, CONSERVANDO la longitud (índices válidos en el original). */
export function foldAddress(s: string): string {
  return s
    .split('')
    .map((c) => {
      const l = c.toLowerCase()
      return l.length === 1 ? (ACCENTS[l] ?? l) : c
    })
    .join('')
}

// Tipos de vía y abreviaturas (más largas primero: la alternancia toma la primera que encaja).
const TYPE_TOKENS: [string, ViaType][] = [
  ['avenida\\s+calle', 'avenida_calle'],
  ['avenida\\s+carrera', 'avenida_carrera'],
  ['av\\.?\\s*(?:calle|cll|cl)', 'avenida_calle'],
  ['av\\.?\\s*(?:carrera|cra|kra|kr|cr)', 'avenida_carrera'],
  ['ac', 'avenida_calle'],
  ['ak', 'avenida_carrera'],
  ['calle|clle|cll|cl', 'calle'],
  ['carrera|carr|cra|crr|kra|kr|cr|k', 'carrera'],
  ['avenida|avda|avd|av', 'avenida'],
  ['diagonal|diag|dg', 'diagonal'],
  ['transversal|transv|trans|trv|tv|tr', 'transversal'],
  ['circular|circ|cir|cq', 'circular'],
  ['autopista|autop|aut', 'autopista'],
]
const TYPE_RE = new RegExp(`(${TYPE_TOKENS.map(([t]) => `(?:${t})`).join('|')})(?![a-z])\\.?`, 'y')
const TYPE_MATCHERS = TYPE_TOKENS.map(([t, type]) => [new RegExp(`^(?:${t})\\.?$`), type] as const)

function typeOf(token: string): ViaType {
  const t = token.replace(/\s+/g, ' ').trim()
  for (const [re, type] of TYPE_MATCHERS) if (re.test(t)) return type
  return 'calle'
}

const QUADRANTS: Record<string, Quadrant> = {
  sur: 'sur',
  norte: 'norte',
  este: 'este',
  oeste: 'oeste',
  oriente: 'este',
  occidente: 'oeste',
}
const QUAD_SRC = 'sur|norte|este|oeste|oriente|occidente'

// Número de vía: "7", "3A", "3 A", "32EE", "26 Bis", "26BisA", "3A Bis B", "1 Sur".
const NUM_RE = new RegExp(
  `\\s*(\\d{1,3})(?:(([a-z])\\3?)(?![a-z])|\\s+([a-z])(?![a-z0-9°]))?(?:\\s*(bis)(?:\\s*([a-z])(?![a-z]))?)?(?:\\s+(${QUAD_SRC}))?(?![a-z0-9])`,
  'y',
)
// Separador entre la vía y la placa: "#", "No.", "N°", "Nro", "Número".
const SEP_RE = /\s*(?:#|n°\.?|nro\.?|no\.?(?![a-z])|num\.?(?![a-z])|numero|n\.)\s*/y
const SPACE_BEFORE_DIGIT_RE = /\s+(?=\d)/y
const PLACA_RE = /\s*-\s*(\d{1,4})(?!\d)/y
const PLACA_SPACE_RE = /\s+(\d{1,4})(?![\da-z])/y
const RANGE_RE =
  /\s*(?:\/|(?:al|a|hasta|y)(?![a-z]))\s*(?:\d{1,3}\s*[a-z]{0,2}(?:\s*bis(?:\s*[a-z])?)?\s*-\s*)?(\d{1,4})(?!\d)/y
const TRAIL_QUAD_RE = new RegExp(`\\s*,?\\s*(${QUAD_SRC})(?![a-z])`, 'y')
// Nombre propio de la vía, hasta el separador o un número ("Avenida Boyacá # 50-20").
const NAME_RE = /\s*([a-z][a-z.' ]{1,40}?)(?=\s*(?:#|n°|nro\.?\s*\d|no\.?\s*\d|\s\d))/y

interface NumberPart {
  number: number
  letter: string | null
  bis: boolean
  bisLetter: string | null
  quadrant: Quadrant | null
}

function sticky(re: RegExp, s: string, pos: number): RegExpExecArray | null {
  re.lastIndex = pos
  return re.exec(s)
}

function readNumber(f: string, pos: number): { part: NumberPart; end: number } | null {
  const m = sticky(NUM_RE, f, pos)
  if (!m) return null
  const letter = (m[2] ?? m[4] ?? '').toUpperCase() || null
  return {
    part: {
      number: Number(m[1]),
      letter,
      bis: !!m[5],
      bisLetter: m[6]?.toUpperCase() ?? null,
      quadrant: m[7] ? (QUADRANTS[m[7]] ?? null) : null,
    },
    end: NUM_RE.lastIndex,
  }
}

const cap = (w: string) => (w ? w.charAt(0).toUpperCase() + w.slice(1) : w)

/** "3A Bis B Sur" (sin el tipo). */
export function viaNumberLabel(
  p: Pick<ViaRef, 'number' | 'letter' | 'bis' | 'bisLetter' | 'quadrant'>,
): string {
  if (p.number === null) return ''
  let s = `${p.number}${p.letter ?? ''}`
  if (p.bis) s += ' Bis'
  if (p.bisLetter) s += ` ${p.bisLetter}`
  if (p.quadrant) s += ` ${cap(p.quadrant)}`
  return s
}

function makeRef(type: ViaType, part: NumberPart | null, name: string | null): ViaRef {
  const base = {
    type,
    number: part?.number ?? null,
    letter: part?.letter ?? null,
    bis: part?.bis ?? false,
    bisLetter: part?.bisLetter ?? null,
    quadrant: part?.quadrant ?? null,
    name,
  }
  const tail = part ? viaNumberLabel(base) : (name ?? '')
  return { ...base, label: `${VIA_TYPE_LABELS[type]} ${tail}`.trim() }
}

const CALLE_AXIS: ViaType[] = ['calle', 'avenida_calle', 'diagonal']
const CARRERA_AXIS: ViaType[] = ['carrera', 'avenida_carrera', 'transversal']

/** Eje de una vía: las calles/diagonales corren en un sentido y las carreras/transversales en el otro. */
export function viaAxis(type: ViaType): 'calle' | 'carrera' | null {
  if (CALLE_AXIS.includes(type)) return 'calle'
  if (CARRERA_AXIS.includes(type)) return 'carrera'
  return null
}

/** Con qué tipos de vía se cruza la principal (la placa no dice el tipo de la vía que cruza). */
export function crossTypesFor(type: ViaType): ViaType[] {
  if (CALLE_AXIS.includes(type)) return ['carrera', 'transversal']
  if (CARRERA_AXIS.includes(type)) return ['calle', 'diagonal']
  return ['calle', 'carrera']
}

function titleName(original: string): string {
  return original
    .trim()
    .replace(/\s+/g, ' ')
    .split(' ')
    .map((w, i) => (i > 0 && /^(de|del|la|las|los|el|y)$/i.test(w) ? w.toLowerCase() : cap(w)))
    .join(' ')
}

/** Vía al inicio del texto (tipo + número o nombre). */
function readVia(
  f: string,
  original: string,
  pos: number,
  allowName: boolean,
): { ref: ViaRef; end: number } | null {
  const t = sticky(TYPE_RE, f, pos)
  if (!t?.[1]) return null
  const type = typeOf(t[1])
  const afterType = TYPE_RE.lastIndex
  const num = readNumber(f, afterType)
  if (num) return { ref: makeRef(type, num.part, null), end: num.end }
  if (!allowName) return null
  const n = sticky(NAME_RE, f, afterType)
  if (!n?.[1]) return null
  const start = afterType + (n[0].length - n[1].length)
  const name = titleName(original.slice(start, start + n[1].length).replace(/\.$/, ''))
  if (name.split(' ').length > 5) return null
  return { ref: makeRef(type, null, name), end: NAME_RE.lastIndex }
}

/**
 * Analiza una dirección colombiana. Devuelve null si el texto no empieza (o no contiene) una vía
 * reconocible: "Edificio Mirador del Parque Chía" → null (se busca como lugar con nombre).
 */
export function parseColombianAddress(text: string): ColombianAddress | null {
  const original = text.normalize('NFC')
  const f = foldAddress(original)
  if (f.length > 300) return null
  // La vía puede venir después de un nombre ("Edificio Mirador del Parque, Calle 7 # 3A-2").
  for (const m of f.matchAll(/(^|[^a-z])(?=[a-z])/g)) {
    const pos = (m.index ?? 0) + (m[1] ?? '').length
    const parsed = parseAt(f, original, pos)
    if (parsed) return parsed
  }
  return null
}

function parseAt(f: string, original: string, pos: number): ColombianAddress | null {
  const main = readVia(f, original, pos, true)
  if (!main) return null
  let end = main.end
  let cross: CrossRef | null = null
  let distance: number | null = null
  let distanceEnd: number | null = null

  const sep = sticky(SEP_RE, f, end)
  const sepEnd = sep
    ? SEP_RE.lastIndex
    : sticky(SPACE_BEFORE_DIGIT_RE, f, end)
      ? SPACE_BEFORE_DIGIT_RE.lastIndex
      : -1
  if (sepEnd < 0 && main.ref.number === null) return null
  const num = sepEnd >= 0 ? readNumber(f, sepEnd) : null
  if (num) {
    const placa = sticky(PLACA_RE, f, num.end) ?? (sep ? sticky(PLACA_SPACE_RE, f, num.end) : null)
    // Sin "#" exigimos el guion de la placa: "Calle 7 3A-2" sí, "Calle 7 3" no.
    if (placa || sep) {
      const types = crossTypesFor(main.ref.type)
      const first = types[0] ?? 'carrera'
      cross = { ...makeRef(first, num.part, null), types }
      end = num.end
      if (placa) {
        distance = Number(placa[1])
        end = placa.index + placa[0].length
        const range = sticky(RANGE_RE, f, end)
        if (range) {
          const v = Number(range[1])
          if (v > distance) distanceEnd = v
          end = range.index + range[0].length
        }
      }
    }
  }
  if (!cross && main.ref.number === null) return null

  // "Calle 45 # 12-30 Sur": el cuadrante final es de la vía del eje correspondiente.
  const trail = sticky(TRAIL_QUAD_RE, f, end)
  let mainRef = main.ref
  if (trail?.[1]) {
    const q = QUADRANTS[trail[1]] ?? null
    const ns = q === 'sur' || q === 'norte'
    const axis = ns ? CALLE_AXIS : CARRERA_AXIS
    const target =
      cross && axis.includes(cross.type)
        ? 'cross'
        : axis.includes(mainRef.type)
          ? 'main'
          : cross
            ? null
            : 'main'
    if (target === 'cross' && cross && !cross.quadrant) {
      cross = {
        ...makeRef(cross.type, { ...partOf(cross), quadrant: q }, null),
        types: cross.types,
      }
    } else if (target === 'main' && !mainRef.quadrant && mainRef.number !== null) {
      mainRef = makeRef(mainRef.type, { ...partOf(mainRef), quadrant: q }, null)
    }
    end = trail.index + trail[0].length
  }

  const raw = original.slice(pos, end).trim()
  const place = placeParts(original.slice(end), f.slice(end))
  const prefix = original
    .slice(0, pos)
    .replace(/[\s,;-]+$/, '')
    .trim()
  const complement = [prefix || null, place.complement].filter(Boolean).join(', ') || null
  let normalized = mainRef.label
  if (cross) {
    const n = viaNumberLabel(cross)
    normalized += ` # ${n}`
    if (distance !== null) normalized += `-${distance}`
    if (distanceEnd !== null) normalized += ` a ${n}-${distanceEnd}`
  }
  return {
    main: mainRef,
    cross,
    distance,
    distanceEnd,
    city: place.city,
    state: place.state,
    complement,
    normalized,
    raw,
  }
}

function partOf(r: ViaRef): NumberPart {
  return {
    number: r.number ?? 0,
    letter: r.letter,
    bis: r.bis,
    bisLetter: r.bisLetter,
    quadrant: r.quadrant,
  }
}

/** Nombre de una vía tal como viene de OSM ("Calle 7 Sur", "Avenida Carrera 68") → ViaRef. */
export function parseVia(text: string): ViaRef | null {
  const original = text.normalize('NFC').trim()
  const f = foldAddress(original)
  // Lo que siga al número se ignora ("Calle 7 (Vía a Tabio)", "Calle 80 Autopista Medellín").
  const v = readVia(f, original, 0, false)
  if (v) return v.ref
  const t = sticky(TYPE_RE, f, 0)
  if (!t?.[1]) return null
  const type = typeOf(t[1])
  const name = original.slice(TYPE_RE.lastIndex).trim()
  // En OSM algunas vías van con ordinal: "Carrera Séptima" (Bogotá) = Carrera 7.
  const ordinal = /^\s*([a-z]+)(?:\s+(sur|norte|este|oeste))?(?![a-z])/.exec(
    f.slice(TYPE_RE.lastIndex),
  )
  const n = ordinal?.[1] ? ORDINALS.indexOf(ordinal[1]) + 1 : 0
  if (n > 0) {
    const quadrant = ordinal?.[2] ? (QUADRANTS[ordinal[2]] ?? null) : null
    return makeRef(type, { number: n, letter: null, bis: false, bisLetter: null, quadrant }, null)
  }
  return name ? makeRef(type, null, titleName(name)) : null
}

const ORDINALS = [
  'primera',
  'segunda',
  'tercera',
  'cuarta',
  'quinta',
  'sexta',
  'septima',
  'octava',
  'novena',
  'decima',
]
const ORDINAL_LABELS = [
  'Primera',
  'Segunda',
  'Tercera',
  'Cuarta',
  'Quinta',
  'Sexta',
  'Séptima',
  'Octava',
  'Novena',
  'Décima',
]

/** "Carrera Séptima" para la Carrera 7 (vías 1–10 sin letra ni bis), como figuran a veces en OSM. */
export function viaOrdinalLabel(r: ViaRef): string | null {
  if (r.number === null || r.number < 1 || r.number > 10 || r.letter || r.bis) return null
  const q = r.quadrant ? ` ${cap(r.quadrant)}` : ''
  return `${VIA_TYPE_LABELS[r.type]} ${ORDINAL_LABELS[r.number - 1]}${q}`
}

const norteless = (q: Quadrant | null) => (q === 'norte' || q === 'oeste' ? null : q)

function compatibleTypes(a: ViaType, b: ViaType): boolean {
  if (a === b) return true
  const calle: ViaType[] = ['calle', 'avenida_calle']
  const carrera: ViaType[] = ['carrera', 'avenida_carrera']
  if (calle.includes(a) && calle.includes(b)) return true
  if (carrera.includes(a) && carrera.includes(b)) return true
  // "Avenida 19" puede figurar en OSM como "Carrera 19" o "Avenida Carrera 19".
  const generic = (t: ViaType) => t === 'avenida'
  const plain = (t: ViaType) => [...calle, ...carrera, 'avenida'].includes(t)
  return (generic(a) && plain(b)) || (generic(b) && plain(a))
}

const foldName = (s: string) =>
  foldAddress(s)
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * ¿Es la misma vía? Tolerante con la forma de escribirla (abreviaturas, "Avenida Calle" = "Calle"),
 * estricta con lo que cambia de vía: letra, bis y cuadrante ("Calle 7" ≠ "Calle 7A" ≠ "Calle 7 Sur").
 */
export function sameVia(a: ViaRef, b: ViaRef): boolean {
  if (!compatibleTypes(a.type, b.type)) return false
  if (a.number !== null || b.number !== null) {
    return (
      a.number === b.number &&
      a.letter === b.letter &&
      a.bis === b.bis &&
      a.bisLetter === b.bisLetter &&
      norteless(a.quadrant) === norteless(b.quadrant)
    )
  }
  const x = foldName(a.name ?? '')
  const y = foldName(b.name ?? '')
  return !!x && !!y && (x === y || x.includes(y) || y.includes(x))
}

/** Valor ordenable de una vía numerada (3 < 3A < 3 Bis < 3B < 4): para saber hacia dónde crecen las placas. */
export function viaValue(
  r: Pick<ViaRef, 'number' | 'letter' | 'bis' | 'bisLetter'>,
): number | null {
  if (r.number === null) return null
  const letter = r.letter ? (r.letter.charCodeAt(0) - 64) / 10 : 0
  const bis = r.bis ? 0.05 + (r.bisLetter ? (r.bisLetter.charCodeAt(0) - 64) / 1000 : 0) : 0
  return r.number + letter + bis
}
