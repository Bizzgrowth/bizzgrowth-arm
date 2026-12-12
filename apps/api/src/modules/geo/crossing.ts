/*
 * Geometría del cruce de vías. Photon no devuelve la línea de cada calle: solo un punto
 * del tramo y su caja (`extent`). Un tramo se aproxima por una diagonal de su caja (las dos
 * pasan por el centro; en tramos rectos una de ellas ES la calle) y la esquina por la
 * intersección de las rectas de un tramo de cada vía, prefiriendo la combinación que menos hay
 * que prolongar. Todo en metros sobre un plano local (equirrectangular: < 0,1 % de error en una
 * ciudad).
 */

export interface StreetSegment {
  lat: number
  lng: number
  /** [oeste, sur, este, norte]; null si Photon no la trae (tramo de un punto). */
  extent: [number, number, number, number] | null
}

export interface XY {
  x: number
  y: number
}

const M_PER_DEG = 111_320

export interface LocalPlane {
  toXY(lat: number, lng: number): XY
  toLatLng(p: XY): { lat: number; lng: number }
}

export function localPlane(origin: { lat: number; lng: number }): LocalPlane {
  const k = Math.cos((origin.lat * Math.PI) / 180)
  return {
    toXY: (lat, lng) => ({
      x: (lng - origin.lng) * M_PER_DEG * k,
      y: (lat - origin.lat) * M_PER_DEG,
    }),
    toLatLng: (p) => ({
      lat: origin.lat + p.y / M_PER_DEG,
      lng: origin.lng + p.x / (M_PER_DEG * k),
    }),
  }
}

type Line = { a: XY; b: XY }

const sub = (p: XY, q: XY): XY => ({ x: p.x - q.x, y: p.y - q.y })
const len = (p: XY) => Math.hypot(p.x, p.y)
const cross2 = (p: XY, q: XY) => p.x * q.y - p.y * q.x

/** Diagonales candidatas de un tramo (una sola si la caja es casi una línea o un punto). */
export function segmentLines(s: StreetSegment, plane: LocalPlane): Line[] {
  if (!s.extent) {
    const c = plane.toXY(s.lat, s.lng)
    return [{ a: c, b: c }]
  }
  const [w, so, e, n] = s.extent
  const sw = plane.toXY(so, w)
  const ne = plane.toXY(n, e)
  const nw = plane.toXY(n, w)
  const se = plane.toXY(so, e)
  const d1 = { a: sw, b: ne }
  const d2 = { a: nw, b: se }
  const width = Math.abs(ne.x - sw.x)
  const height = Math.abs(ne.y - sw.y)
  // Caja delgada: las dos diagonales son prácticamente la misma recta.
  if (width < 6 || height < 6 || width / height > 6 || height / width > 6) return [d1]
  return [d1, d2]
}

/** Distancia de un punto al segmento [a, b]. */
export function distToSegment(p: XY, l: Line): number {
  const d = sub(l.b, l.a)
  const L2 = d.x * d.x + d.y * d.y
  if (L2 === 0) return len(sub(p, l.a))
  const t = Math.max(0, Math.min(1, ((p.x - l.a.x) * d.x + (p.y - l.a.y) * d.y) / L2))
  return len(sub(p, { x: l.a.x + t * d.x, y: l.a.y + t * d.y }))
}

/** Intersección de las rectas (infinitas) de dos segmentos; null si son casi paralelas (< 20°). */
export function lineIntersection(l1: Line, l2: Line): XY | null {
  const r = sub(l1.b, l1.a)
  const s = sub(l2.b, l2.a)
  const lr = len(r)
  const ls = len(s)
  if (lr === 0 || ls === 0) return null
  const den = cross2(r, s)
  if (Math.abs(den) / (lr * ls) < 0.34) return null
  const t = cross2(sub(l2.a, l1.a), s) / den
  return { x: l1.a.x + t * r.x, y: l1.a.y + t * r.y }
}

/** Puntos más cercanos entre dos segmentos (muestreo de extremos: suficiente para tramos cortos). */
function closestMidpoint(l1: Line, l2: Line): { p: XY; gap: number } {
  const options = [
    { p: l1.a, d: distToSegment(l1.a, l2) },
    { p: l1.b, d: distToSegment(l1.b, l2) },
    { p: l2.a, d: distToSegment(l2.a, l1) },
    { p: l2.b, d: distToSegment(l2.b, l1) },
  ].sort((x, y) => x.d - y.d)
  const best = options[0] ?? { p: l1.a, d: 0 }
  // El otro extremo del hueco: el punto del otro segmento más cercano a `best.p`.
  const other = best.p === l1.a || best.p === l1.b ? l2 : l1
  const d = sub(other.b, other.a)
  const L2 = d.x * d.x + d.y * d.y
  const t =
    L2 === 0
      ? 0
      : Math.max(0, Math.min(1, ((best.p.x - other.a.x) * d.x + (best.p.y - other.a.y) * d.y) / L2))
  const q = { x: other.a.x + t * d.x, y: other.a.y + t * d.y }
  return { p: { x: (best.p.x + q.x) / 2, y: (best.p.y + q.y) / 2 }, gap: best.d }
}

export interface Crossing {
  point: XY
  /** Metros que hubo que prolongar los tramos (o el hueco entre ellos): menor = más confiable. */
  cost: number
  /** Dirección unitaria de la vía principal en la esquina (null si el tramo es un punto). */
  mainDir: XY | null
  mainIndex: number
  crossIndex: number
}

/** Mejor esquina entre los tramos de la vía principal y los de la vía que cruza. */
export function bestCrossing(
  main: StreetSegment[],
  cross: StreetSegment[],
  plane: LocalPlane,
): Crossing | null {
  let best: Crossing | null = null
  const consider = (c: Crossing) => {
    if (!best || c.cost < best.cost) best = c
  }
  for (const [mainIndex, m] of main.entries()) {
    const mLines = segmentLines(m, plane)
    for (const [crossIndex, c] of cross.entries()) {
      for (const ml of mLines) {
        const mainDir = unit(sub(ml.b, ml.a))
        for (const cl of segmentLines(c, plane)) {
          const p = lineIntersection(ml, cl)
          if (p) {
            const cost = Math.max(distToSegment(p, ml), distToSegment(p, cl))
            consider({ point: p, cost, mainDir, mainIndex, crossIndex })
          }
          // El punto medio del hueco es una estimación más burda: pesa 1,5×.
          const g = closestMidpoint(ml, cl)
          consider({ point: g.p, cost: g.gap * 1.5 + 1, mainDir, mainIndex, crossIndex })
        }
      }
    }
  }
  return best
}

function unit(v: XY): XY | null {
  const l = len(v)
  return l === 0 ? null : { x: v.x / l, y: v.y / l }
}

/**
 * Sentido en que crecen las placas por la vía principal: +1 = el de `mainDir`, -1 = el contrario,
 * 0 = no se sabe. Cada vía del mismo eje que la del cruce (p. ej. Carrera 4 y Carrera 3 cerca de
 * la Carrera 3A) vota según dónde corta a la principal y si su número es mayor o menor.
 */
export function placaDirection(
  corner: XY,
  mainDir: XY,
  crossValue: number,
  others: { segment: StreetSegment; value: number }[],
  plane: LocalPlane,
): 1 | -1 | 0 {
  const mainLine = {
    a: corner,
    b: { x: corner.x + mainDir.x * 100, y: corner.y + mainDir.y * 100 },
  }
  let votes = 0
  for (const o of others) {
    if (o.value === crossValue) continue
    let hit: XY | null = null
    let hitCost = Number.POSITIVE_INFINITY
    for (const l of segmentLines(o.segment, plane)) {
      const p = lineIntersection(mainLine, l)
      if (!p) continue
      const c = distToSegment(p, l)
      if (c < hitCost) {
        hit = p
        hitCost = c
      }
    }
    if (!hit || hitCost > 150) continue
    const t = (hit.x - corner.x) * mainDir.x + (hit.y - corner.y) * mainDir.y
    if (Math.abs(t) < 5 || Math.abs(t) > 800) continue
    // Las más cercanas pesan más.
    votes += Math.sign(t) * Math.sign(o.value - crossValue) * (1 / Math.max(30, Math.abs(t)))
  }
  return votes > 0 ? 1 : votes < 0 ? -1 : 0
}

export function moveAlong(p: XY, dir: XY, meters: number): XY {
  return { x: p.x + dir.x * meters, y: p.y + dir.y * meters }
}
