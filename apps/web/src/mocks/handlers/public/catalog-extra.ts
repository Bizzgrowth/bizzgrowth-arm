import type { PublicProperty } from '@inmobiliaria/contracts'

/*
 * Más inmuebles de demostración (solo con `VITE_USE_MOCKS=true`) para que el portal tenga
 * varias páginas (24 por página) y el mapa del listado muestre marcadores repartidos por el Valle
 * de Aburrá. Mismas fotos de Unsplash que el resto del mock (licencia Unsplash).
 */

type Photo =
  | 'facade'
  | 'modern'
  | 'house'
  | 'living'
  | 'apartment'
  | 'livingBright'
  | 'loft'
  | 'kitchen'
  | 'bedroom'
  | 'villa'

export interface ExtraRow {
  type: PublicProperty['propertyType']
  op: 'sale' | 'rent'
  city: string
  zone: string
  at: [number, number]
  price: number
  beds: number | null
  baths: number | null
  parking: number | null
  area: number
  stratum: number | null
  photos: Photo[]
  featured?: boolean
}

const TITLE: Record<PublicProperty['propertyType'], string> = {
  apartment: 'Apartamento',
  house: 'Casa',
  office: 'Oficina',
  commercial: 'Local',
  land: 'Lote',
  warehouse: 'Bodega',
}

export const extraTitle = (r: ExtraRow) =>
  `${TITLE[r.type]} ${r.op === 'rent' ? 'en arriendo ' : ''}en ${r.zone}, ${r.city}`

// biome-ignore format: tabla de datos de demostración, una fila por inmueble
export const EXTRA_ROWS: ExtraRow[] = [
  { type: 'apartment', op: 'sale', city: 'Medellín', zone: 'Laureles', at: [6.2455, -75.5961], price: 520_000_000, beds: 3, baths: 2, parking: 1, area: 98, stratum: 5, photos: ['apartment', 'living', 'kitchen'] },
  { type: 'apartment', op: 'rent', city: 'Medellín', zone: 'El Poblado', at: [6.2003, -75.5689], price: 4_800_000, beds: 2, baths: 2, parking: 1, area: 84, stratum: 6, photos: ['livingBright', 'bedroom', 'kitchen'] },
  { type: 'house', op: 'sale', city: 'Envigado', zone: 'Zúñiga', at: [6.1802, -75.5842], price: 1_150_000_000, beds: 4, baths: 4, parking: 2, area: 220, stratum: 5, photos: ['house', 'facade', 'living'], featured: true },
  { type: 'apartment', op: 'sale', city: 'Sabaneta', zone: 'Las Lomitas', at: [6.1478, -75.6097], price: 395_000_000, beds: 3, baths: 2, parking: 1, area: 76, stratum: 4, photos: ['apartment', 'bedroom'] },
  { type: 'office', op: 'rent', city: 'Medellín', zone: 'El Poblado', at: [6.2085, -75.5711], price: 6_500_000, beds: null, baths: 2, parking: 2, area: 110, stratum: null, photos: ['modern', 'loft'] },
  { type: 'apartment', op: 'sale', city: 'Medellín', zone: 'Belén', at: [6.2321, -75.6046], price: 330_000_000, beds: 3, baths: 2, parking: 1, area: 72, stratum: 4, photos: ['livingBright', 'kitchen'] },
  { type: 'house', op: 'rent', city: 'Envigado', zone: 'La Magnolia', at: [6.1689, -75.5846], price: 5_200_000, beds: 4, baths: 3, parking: 2, area: 190, stratum: 5, photos: ['facade', 'house', 'kitchen'] },
  { type: 'commercial', op: 'rent', city: 'Medellín', zone: 'Estadio', at: [6.2537, -75.5902], price: 3_900_000, beds: null, baths: 1, parking: null, area: 64, stratum: null, photos: ['loft', 'modern'] },
  { type: 'apartment', op: 'sale', city: 'Bello', zone: 'Cabañas', at: [6.3311, -75.5653], price: 245_000_000, beds: 3, baths: 2, parking: 1, area: 62, stratum: 3, photos: ['apartment', 'bedroom'] },
  { type: 'land', op: 'sale', city: 'Rionegro', zone: 'Llanogrande', at: [6.1213, -75.4198], price: 890_000_000, beds: null, baths: null, parking: null, area: 2_400, stratum: null, photos: ['villa'] },
  { type: 'apartment', op: 'rent', city: 'Medellín', zone: 'Laureles', at: [6.2431, -75.5918], price: 2_900_000, beds: 2, baths: 2, parking: 1, area: 70, stratum: 5, photos: ['living', 'kitchen', 'bedroom'] },
  { type: 'apartment', op: 'sale', city: 'Medellín', zone: 'Envigado límite', at: [6.1873, -75.5779], price: 610_000_000, beds: 3, baths: 3, parking: 2, area: 118, stratum: 5, photos: ['livingBright', 'living', 'kitchen'], featured: true },
  { type: 'house', op: 'sale', city: 'Rionegro', zone: 'San Antonio de Pereira', at: [6.1252, -75.3949], price: 780_000_000, beds: 4, baths: 3, parking: 2, area: 205, stratum: 4, photos: ['villa', 'house', 'living'] },
  { type: 'warehouse', op: 'rent', city: 'Itagüí', zone: 'Ditaires', at: [6.1765, -75.6142], price: 12_000_000, beds: null, baths: 2, parking: 3, area: 650, stratum: null, photos: ['loft'] },
  { type: 'apartment', op: 'sale', city: 'Itagüí', zone: 'Suramérica', at: [6.1689, -75.6065], price: 310_000_000, beds: 3, baths: 2, parking: 1, area: 68, stratum: 4, photos: ['apartment', 'kitchen'] },
  { type: 'apartment', op: 'rent', city: 'Sabaneta', zone: 'Mayorca', at: [6.1582, -75.6041], price: 2_400_000, beds: 2, baths: 2, parking: 1, area: 61, stratum: 4, photos: ['bedroom', 'livingBright'] },
  { type: 'office', op: 'sale', city: 'Medellín', zone: 'Ciudad del Río', at: [6.2234, -75.5735], price: 690_000_000, beds: null, baths: 2, parking: 2, area: 95, stratum: null, photos: ['modern', 'loft'] },
  { type: 'apartment', op: 'sale', city: 'Medellín', zone: 'Robledo', at: [6.2789, -75.5947], price: 210_000_000, beds: 2, baths: 1, parking: null, area: 55, stratum: 3, photos: ['apartment'] },
  { type: 'house', op: 'sale', city: 'Medellín', zone: 'Conquistadores', at: [6.2502, -75.5843], price: 1_380_000_000, beds: 5, baths: 4, parking: 2, area: 280, stratum: 5, photos: ['facade', 'living', 'kitchen', 'bedroom'] },
  { type: 'apartment', op: 'sale', city: 'Envigado', zone: 'Otraparte', at: [6.1715, -75.5873], price: 455_000_000, beds: 3, baths: 2, parking: 1, area: 88, stratum: 5, photos: ['livingBright', 'kitchen'] },
  { type: 'commercial', op: 'sale', city: 'Sabaneta', zone: 'Parque principal', at: [6.1512, -75.6158], price: 540_000_000, beds: null, baths: 1, parking: null, area: 58, stratum: null, photos: ['modern'] },
  { type: 'apartment', op: 'rent', city: 'Medellín', zone: 'Belén', at: [6.2265, -75.5998], price: 2_100_000, beds: 3, baths: 2, parking: 1, area: 74, stratum: 4, photos: ['living', 'bedroom'] },
  { type: 'house', op: 'rent', city: 'Rionegro', zone: 'Fontibón', at: [6.1491, -75.3661], price: 4_300_000, beds: 3, baths: 3, parking: 2, area: 160, stratum: 4, photos: ['house', 'villa'] },
  { type: 'apartment', op: 'sale', city: 'Medellín', zone: 'Las Palmas', at: [6.2139, -75.5568], price: 1_050_000_000, beds: 3, baths: 4, parking: 2, area: 165, stratum: 6, photos: ['livingBright', 'living', 'kitchen', 'bedroom'] },
  { type: 'apartment', op: 'sale', city: 'Bello', zone: 'Niquía', at: [6.3398, -75.5481], price: 198_000_000, beds: 3, baths: 2, parking: null, area: 58, stratum: 3, photos: ['apartment', 'kitchen'] },
  { type: 'land', op: 'sale', city: 'Guarne', zone: 'Chaparral', at: [6.2671, -75.4332], price: 420_000_000, beds: null, baths: null, parking: null, area: 3_200, stratum: null, photos: ['villa'] },
]
