/**
 * Geometría ÚNICA de la marca Bizzgrowth ARM. Solo importa los trazos del logo (`arm-trazos.ts`,
 * datos puros): la usan los componentes React (`components/brand`) y el generador de archivos
 * (`apps/web/scripts/brand/brand-assets.ts`, que Node ejecuta directamente), así que el favicon,
 * los PNG, el manifest, la imagen Open Graph y el logo en pantalla salen de los mismos trazos.
 * Reglas de uso: `docs/diseno/MARCA.md`.
 *
 * El logo: un edificio (torre con remate inclinado, ala baja y volumen trasero) a la izquierda del
 * texto «ARM», y debajo «BIZZGROWTH» en mayúsculas espaciadas. Unidades de las composiciones =
 * rejilla del edificio (98 de alto).
 */
import {
  ARM_DESCRIPTOR,
  ARM_EDIFICIO_AZUL,
  ARM_EDIFICIO_GRIS,
  ARM_EDIFICIO_VERDE,
  ARM_NOMBRE,
  type Trazo,
} from './arm-trazos.ts'

/** Nombre de la marca (texto accesible, títulos, metadatos). */
export const BRAND_NAME = 'Bizzgrowth ARM'

/* ------------------------------------------------------------------------------------------------
 * Paleta (sRGB). Contrastes WCAG en `docs/diseno/MARCA.md` § Paleta.
 * ---------------------------------------------------------------------------------------------- */

export const BRAND_COLORS = {
  /** Azul de marca: «ARM», la torre y las ventanas. 12,7:1 sobre blanco. */
  navy: '#1c3259',
  /** Verde de marca: ala baja del edificio. Gráfico (3:1+), no para texto pequeño sobre blanco (4,3:1). */
  green: '#4a866e',
  /** Gris de marca: volumen trasero del edificio (solo gráfico, 3,6:1 sobre blanco). */
  gray: '#86868f',
  /** Pizarra: «BIZZGROWTH». 10,1:1 sobre blanco. */
  slate: '#3f3f5a',
  /** Versión oscura: verde aclarado (8,8:1 sobre Noche · 6,1:1 sobre el azul de marca). */
  greenLight: '#7dc2a5',
  /** Versión oscura: gris claro (7,3:1 sobre Noche). */
  grayLight: '#a3a3ad',
  /** Versión oscura: «BIZZGROWTH» (12,4:1 sobre Noche · 8,7:1 sobre el azul de marca). */
  slateLight: '#d3d4e0',
  /** Noche: fondos oscuros de marca (velos, Open Graph). Azul de marca muy oscuro. */
  night: '#0a152a',
  white: '#ffffff',
  /** Manifest / theme-color. */
  background: '#f8fafd',
  backgroundDark: '#0a152a',
} as const

/** Tinta de cada pieza del logo; cada versión de color la traduce a un color concreto. */
export type BrandInk = 'navy' | 'green' | 'gray' | 'descriptor'

/** Colores por tinta de las versiones de archivo (`color` = original, `oscuro` = sobre fondo oscuro). */
export const INK_PALETTES = {
  color: {
    navy: BRAND_COLORS.navy,
    green: BRAND_COLORS.green,
    gray: BRAND_COLORS.gray,
    descriptor: BRAND_COLORS.slate,
  },
  oscuro: {
    navy: BRAND_COLORS.white,
    green: BRAND_COLORS.greenLight,
    gray: BRAND_COLORS.grayLight,
    descriptor: BRAND_COLORS.slateLight,
  },
} as const satisfies Record<string, Record<BrandInk, string>>

/* ------------------------------------------------------------------------------------------------
 * Piezas y composiciones.
 * ---------------------------------------------------------------------------------------------- */

export type BrandRole = 'mark' | 'name' | 'descriptor'

export interface BrandPart {
  role: BrandRole
  ink: BrandInk
  d: string
  /** Transformación SVG (`translate(...) scale(...)`); vacía si la pieza va en su sitio. */
  transform: string
  evenOdd: boolean
}

export interface BrandLockup {
  /** Caja de tinta exacta: `[x, y, ancho, alto]` para `viewBox`. */
  viewBox: readonly [number, number, number, number]
  parts: BrandPart[]
}

export type BrandLayout =
  | 'isotipo'
  | 'horizontal'
  | 'vertical'
  | 'line'
  | 'wordmark'
  | 'wordmark-line'

type Box = readonly [number, number, number, number]

const r3 = (v: number) => Math.round(v * 1000) / 1000

/** El edificio usa `evenodd` (ventanas = huecos); los textos, `nonzero` (sus contornos se solapan). */
const part = (role: BrandRole, ink: BrandInk, t: Trazo, transform = ''): BrandPart => ({
  role,
  ink,
  d: t.d,
  transform,
  evenOdd: role === 'mark',
})

function union(...boxes: Box[]): Box {
  return [
    Math.min(...boxes.map((b) => b[0])),
    Math.min(...boxes.map((b) => b[1])),
    Math.max(...boxes.map((b) => b[2])),
    Math.max(...boxes.map((b) => b[3])),
  ]
}

const toViewBox = (b: Box) => [r3(b[0]), r3(b[1]), r3(b[2] - b[0]), r3(b[3] - b[1])] as const

/** Edificio (isotipo) en el orden de pintura: el gris va DEBAJO del azul (se tocan). */
export const ISOTIPO_PARTS: BrandPart[] = [
  part('mark', 'gray', ARM_EDIFICIO_GRIS),
  part('mark', 'green', ARM_EDIFICIO_VERDE),
  part('mark', 'navy', ARM_EDIFICIO_AZUL),
]
/** Caja de tinta del edificio `[x0, y0, x1, y1]` (unidades del logo). */
export const ISOTIPO_BBOX: Box = union(
  ARM_EDIFICIO_GRIS.bbox,
  ARM_EDIFICIO_VERDE.bbox,
  ARM_EDIFICIO_AZUL.bbox,
)

/** Proporciones de las composiciones (ver MARCA.md § Versiones). */
export const LOCKUP_SPEC = {
  /** Altura de mayúsculas de «ARM» (unidades del edificio). */
  nameCap: 60,
  /** Separación edificio → «ARM». */
  nameGap: 26,
  /** Línea base de «ARM» (el edificio apoya en y = 98). */
  nameBaseline: 68,
  /** Una línea: altura de mayúsculas de «BIZZGROWTH». */
  lineDescriptorCap: 24,
  /** Una línea: separación «ARM» → descriptor. */
  lineGap: 30,
} as const

/** Coloca un texto (mayúsculas = 100) con su esquina izquierda en `x` y su base en `baseline`. */
function placeText(t: Trazo, x: number, baseline: number, cap: number) {
  const k = cap / 100
  const tx = x - t.bbox[0] * k
  const ty = baseline - 100 * k
  const box: Box = [x, ty + t.bbox[1] * k, x + (t.bbox[2] - t.bbox[0]) * k, ty + t.bbox[3] * k]
  return { transform: `translate(${r3(tx)} ${r3(ty)}) scale(${r3(k)})`, box }
}

const NAME_X = ISOTIPO_BBOX[2] + LOCKUP_SPEC.nameGap
const NAME_PLACE = placeText(ARM_NOMBRE, NAME_X, LOCKUP_SPEC.nameBaseline, LOCKUP_SPEC.nameCap)
const NAME = part('name', 'navy', ARM_NOMBRE, NAME_PLACE.transform)
/** Monograma: edificio + «ARM». */
const MONOGRAM_BOX = union(ISOTIPO_BBOX, NAME_PLACE.box)

/** Completo: «BIZZGROWTH» bajo «ARM», con el mismo ancho que «ARM» y apoyado en la base del edificio. */
function fullLockup(): BrandLockup {
  const nameWidth = NAME_PLACE.box[2] - NAME_PLACE.box[0]
  const natural = ARM_DESCRIPTOR.bbox[2] - ARM_DESCRIPTOR.bbox[0]
  const cap = (nameWidth / natural) * 100
  const place = placeText(ARM_DESCRIPTOR, NAME_X, ISOTIPO_BBOX[3], cap)
  return {
    viewBox: toViewBox(union(MONOGRAM_BOX, place.box)),
    parts: [
      ...ISOTIPO_PARTS,
      NAME,
      part('descriptor', 'descriptor', ARM_DESCRIPTOR, place.transform),
    ],
  }
}

/** Una línea: edificio, «ARM» y «BIZZGROWTH» a la derecha, centrado en la altura de «ARM». */
function lineLockup(): BrandLockup {
  const cap = LOCKUP_SPEC.lineDescriptorCap
  const nameMid = LOCKUP_SPEC.nameBaseline - LOCKUP_SPEC.nameCap / 2
  const place = placeText(
    ARM_DESCRIPTOR,
    NAME_PLACE.box[2] + LOCKUP_SPEC.lineGap,
    nameMid + cap / 2,
    cap,
  )
  return {
    viewBox: toViewBox(union(MONOGRAM_BOX, place.box)),
    parts: [
      ...ISOTIPO_PARTS,
      NAME,
      part('descriptor', 'descriptor', ARM_DESCRIPTOR, place.transform),
    ],
  }
}

const FULL = fullLockup()
const LINE = lineLockup()

/**
 * Todas las composiciones. La principal ya es apilada, así que `horizontal` y `vertical` son el
 * logo completo; `line` pone «BIZZGROWTH» a la derecha para cabeceras bajas; `wordmark` es el
 * edificio con «ARM», sin descriptor.
 */
export const BRAND_LOCKUPS: Record<BrandLayout, BrandLockup> = {
  isotipo: { viewBox: toViewBox(ISOTIPO_BBOX), parts: ISOTIPO_PARTS },
  horizontal: FULL,
  vertical: FULL,
  line: LINE,
  wordmark: { viewBox: toViewBox(MONOGRAM_BOX), parts: [...ISOTIPO_PARTS, NAME] },
  'wordmark-line': LINE,
}

/* ------------------------------------------------------------------------------------------------
 * Isotipo simplificado para tamaños pequeños (favicon 16–32 px, barra lateral colapsada).
 * El mismo edificio redibujado en una rejilla de 48 con módulos de 3 (= 1 px exacto a 16 px):
 * torre azul con el remate inclinado, ala baja verde, volumen gris detrás y base azul. Sin
 * ventanas: por debajo de ~40 px no se leen.
 * ---------------------------------------------------------------------------------------------- */

/** Rejilla del isotipo pequeño y de los íconos de app (unidades = px a 48 px). */
export const ISO_GRID = 48

export const ISOTIPO_SMALL_PARTS: BrandPart[] = [
  { role: 'mark', ink: 'gray', d: 'M27 42V18H45V42Z', transform: '', evenOdd: false },
  { role: 'mark', ink: 'green', d: 'M3 42V27L12 21V42Z', transform: '', evenOdd: false },
  {
    role: 'mark',
    ink: 'navy',
    d: 'M15 42V12L30 3V42ZM3 42H45V45H3Z',
    transform: '',
    evenOdd: false,
  },
]
/** Caja de tinta del isotipo pequeño (rejilla de 48, centrada). */
export const ISOTIPO_SMALL_BBOX: Box = [3, 3, 45, 45]
/** Por debajo de este lado (px) se usa el isotipo simplificado. */
export const ISOTIPO_SMALL_MAX = 40

/* ------------------------------------------------------------------------------------------------
 * Ícono de aplicación (baldosa azul de marca con el edificio en versión oscura): favicon, PNG, manifest.
 * ---------------------------------------------------------------------------------------------- */

export const APP_ICON = {
  radius: 10.5,
  /** Lado del edificio dentro de la baldosa (fracción de la rejilla). */
  scale: 0.7,
  /** Favicons de 16–48 px (isotipo simplificado, casi a sangre para ganar nitidez). */
  smallScale: 0.84,
  /** apple-touch-icon (a sangre; iOS redondea las esquinas). */
  appleScale: 0.66,
  /** En el ícono maskable el contenido debe caber en el círculo seguro (80 %). */
  maskableScale: 0.56,
} as const

/**
 * Transformación que encaja una caja de tinta, centrada, en un cuadrado de lado `ISO_GRID · scale`
 * dentro de la rejilla de 48 (para la baldosa del ícono).
 */
export function fitTransform(bbox: Box, scale: number) {
  const [x0, y0, x1, y1] = bbox
  const side = ISO_GRID * scale
  const k = side / Math.max(x1 - x0, y1 - y0)
  const tx = ISO_GRID / 2 - ((x0 + x1) / 2) * k
  const ty = ISO_GRID / 2 - ((y0 + y1) / 2) * k
  return `translate(${r3(tx)} ${r3(ty)}) scale(${r3(k)})`
}
