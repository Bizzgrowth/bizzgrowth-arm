import {
  type ColombianAddress,
  type CrossRef,
  foldAddress,
  type GeoArea,
  type GeoPlace,
  type GeoPrecision,
  sameVia,
  VIA_TYPE_LABELS,
  type ViaRef,
  viaAxis,
  viaNumberLabel,
  viaOrdinalLabel,
  viaValue,
} from '@inmobiliaria/contracts'
import {
  bestCrossing,
  type Crossing,
  localPlane,
  moveAlong,
  placaDirection,
  type XY,
} from './crossing'
import { distanceMeters } from './geometry'
import { inArea, type PhotonStreet } from './photon-streets'

/*
 * Geocodificación de direcciones colombianas por cruce de vías. En OSM casi ningún
 * edificio de Colombia trae placa, pero las vías sí tienen nombre ("Calle 7", "Carrera 3A"):
 *   1. se buscan los tramos de la vía principal y de la que cruza DENTRO del municipio;
 *   2. la esquina = la mejor intersección entre un tramo de cada una (crossing.ts);
 *   3. se afina con las vías alrededor de esa esquina (reverse de Photon);
 *   4. se desplaza por la vía principal los metros de la placa (rango → su punto medio), hacia
 *      donde crecen los números de las vías del mismo eje que la del cruce.
 * Si no hay cruce se devuelve la vía (`via`); si no hay vía, null (la web centra en la ciudad).
 */

export interface AddressLookups {
  /** Tramos de una vía por nombre, ya restringidos al municipio. Lanza si el proveedor falla. */
  streets(q: string): Promise<PhotonStreet[]>
  /** Tramos de vías alrededor de un punto. */
  near(lat: number, lng: number): Promise<PhotonStreet[]>
}

/** Una esquina que exige prolongar los tramos más que esto no se considera encontrada. */
const MAX_CORNER_COST_M = 400
/** Tope del desplazamiento por la placa (una cuadra larga). */
const MAX_PLACA_M = 300

const sameCity = (a: string, b: string) => {
  const x = foldAddress(a).trim()
  const y = foldAddress(b).trim()
  return x === y || x.startsWith(`${y},`) || y.startsWith(`${x},`)
}

/**
 * Tramos de la vía `ref` dentro del municipio: dentro de su caja y, si Photon trae la ciudad, de
 * esa ciudad (la caja de Bogotá toca Soacha, que también tiene su "Carrera 7").
 */
const matching = (list: PhotonStreet[], ref: ViaRef, area: GeoArea | null) =>
  list.filter(
    (s) =>
      s.via &&
      sameVia(ref, s.via) &&
      (!area || (inArea(area, s) && (!s.city || sameCity(s.city, area.name)))),
  )

/** Busca la vía por su nombre y, en las vías 1–10, también por el ordinal ("Carrera Séptima"). */
async function searchVia(ref: ViaRef, area: GeoArea | null, look: AddressLookups) {
  const alias = viaOrdinalLabel(ref)
  const lists = await Promise.all(
    [ref.label, ...(alias ? [alias] : [])].map((q) => look.streets(q)),
  )
  return matching(lists.flat(), ref, area)
}

function withType(cross: CrossRef, type: CrossRef['type']): CrossRef {
  return { ...cross, type, label: `${VIA_TYPE_LABELS[type]} ${viaNumberLabel(cross)}` }
}

/** La vía del cruce puede ser Carrera o Transversal (la placa no dice el tipo): se prueban en orden. */
async function findCross(cross: CrossRef, area: GeoArea | null, look: AddressLookups) {
  const first = withType(cross, cross.types[0] ?? cross.type)
  for (const type of cross.types) {
    const ref = withType(cross, type)
    const segs = await searchVia(ref, area, look)
    if (segs.length) return { ref, segs }
  }
  return { ref: first, segs: [] as PhotonStreet[] }
}

/** Metros desde la esquina: la placa, o el punto medio del rango ("3A-2 a 3A-104" → 53 m). */
export function placaMeters(a: Pick<ColombianAddress, 'distance' | 'distanceEnd'>): number {
  if (a.distance === null) return 0
  const d = a.distanceEnd !== null ? (a.distance + a.distanceEnd) / 2 : a.distance
  return Math.min(MAX_PLACA_M, d)
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6

function toPlace(
  addr: ColombianAddress,
  at: { lat: number; lng: number },
  precision: GeoPrecision,
  nearest: PhotonStreet | undefined,
  area: GeoArea | null,
  cross: string | null,
): GeoPlace {
  const city = area?.name ?? nearest?.city ?? addr.city
  const state = area?.state ?? nearest?.state ?? addr.state
  const district = nearest?.district ?? null
  const seen = new Set<string>()
  const label = [addr.raw, district, city, state]
    .filter((p): p is string => !!p && !seen.has(p.toLowerCase()) && !!seen.add(p.toLowerCase()))
    .join(', ')
  const rest = addr.normalized.slice(addr.main.label.length).trim()
  return {
    id: `${precision}:${addr.normalized.toLowerCase().replace(/\s+/g, '')}:${city ?? ''}`,
    name: addr.raw,
    label,
    street: addr.main.label,
    houseNumber: rest || null,
    neighbourhood: district,
    city,
    state,
    country: 'Colombia',
    countryCode: 'co',
    lat: round6(at.lat),
    lng: round6(at.lng),
    precision,
    cross,
  }
}

/** Solo la vía: el tramo más cercano a la vía del cruce (si se encontró) o al centro del municipio. */
function viaOnly(
  addr: ColombianAddress,
  main: PhotonStreet[],
  near: { lat: number; lng: number } | null,
  area: GeoArea | null,
  cross: string | null,
): GeoPlace | null {
  const ref = near ?? area
  const sorted = ref
    ? [...main].sort((a, b) => distanceMeters(a, ref) - distanceMeters(b, ref))
    : main
  const seg = sorted[0]
  return seg ? toPlace(addr, seg, 'via', seg, area, cross) : null
}

const centroid = (segs: PhotonStreet[]) =>
  segs.length
    ? {
        lat: segs.reduce((s, x) => s + x.lat, 0) / segs.length,
        lng: segs.reduce((s, x) => s + x.lng, 0) / segs.length,
      }
    : null

export async function geocodeAddress(
  addr: ColombianAddress,
  area: GeoArea | null,
  look: AddressLookups,
): Promise<GeoPlace | null> {
  const [main, crossFound] = await Promise.all([
    searchVia(addr.main, area, look),
    addr.cross ? findCross(addr.cross, area, look) : null,
  ])
  if (main.length === 0) return null
  const crossLabel = crossFound?.ref.label ?? null
  if (!addr.cross || !crossFound || crossFound.segs.length === 0) {
    return viaOnly(addr, main, null, area, crossLabel)
  }
  const crossRef = crossFound.ref
  const first = main[0]
  if (!first) return null
  const plane = localPlane(area ?? first)
  let corner: Crossing | null = bestCrossing(main, crossFound.segs, plane)
  if (!corner || corner.cost > MAX_CORNER_COST_M * 3) {
    return viaOnly(addr, main, centroid(crossFound.segs), area, crossLabel)
  }

  // Afinar con los tramos alrededor de la esquina (Photon deja un tramo por calle en cada búsqueda).
  const rough = plane.toLatLng(corner.point)
  const around = await look.near(rough.lat, rough.lng)
  const localMain = matching(around, addr.main, null)
  const localCross = matching(around, crossRef, null)
  if (localMain.length && localCross.length) {
    const refined = bestCrossing(
      [...localMain, ...main],
      [...localCross, ...crossFound.segs],
      plane,
    )
    if (refined && refined.cost < corner.cost) corner = refined
  }
  if (corner.cost > MAX_CORNER_COST_M) {
    return viaOnly(addr, main, centroid(crossFound.segs), area, crossLabel)
  }

  let point: XY = corner.point
  const meters = placaMeters(addr)
  const crossValue = viaValue(crossRef)
  if (meters > 4 && corner.mainDir && crossValue !== null) {
    const axis = viaAxis(crossRef.type)
    const others = around.flatMap((s) => {
      const v = s.via ? viaValue(s.via) : null
      const sameAxis = s.via && viaAxis(s.via.type) === axis
      const sameQuadrant = (s.via?.quadrant ?? null) === (crossRef.quadrant ?? null)
      return v !== null && sameAxis && sameQuadrant ? [{ segment: s, value: v }] : []
    })
    const sign = placaDirection(corner.point, corner.mainDir, crossValue, others, plane)
    if (sign !== 0) point = moveAlong(point, corner.mainDir, sign * meters)
  }
  const at = plane.toLatLng(point)
  const nearest = [...localMain, ...main].sort(
    (a, b) => distanceMeters(a, at) - distanceMeters(b, at),
  )[0]
  return toPlace(addr, at, 'cruce', nearest, area, crossRef.label)
}
