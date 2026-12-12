import type { PhotonFeature } from '../../src/modules/geo/providers'

/*
 * Respuestas de Photon tomadas de los datos reales de OpenStreetMap de Chía (Cundinamarca),
 * recortadas a lo que usa el geocodificador. Sin red: las pruebas las sirven con un fetch
 * simulado. Edificio Mirador del Parque (Calle 7 #3A-2 a 3A-104) está en 4.921941, -74.023403.
 */

export const MIRADOR_PARQUE = { lat: 4.921941, lng: -74.023403 }

type Extent = [number, number, number, number]

function street(name: string, lng: number, lat: number, extent: Extent, extra = {}): PhotonFeature {
  return {
    geometry: { coordinates: [lng, lat] },
    properties: {
      osm_type: 'W',
      osm_key: 'highway',
      osm_value: 'residential',
      type: 'street',
      name,
      district: 'Canelón',
      city: 'Chía',
      county: 'Chía',
      state: 'Cundinamarca',
      countrycode: 'CO',
      extent,
      ...extra,
    },
  }
}

/** `/api?q=Chía…&layer=city&layer=county&layer=state`. */
export const CHIA_AREA: PhotonFeature[] = [
  {
    geometry: { coordinates: [-74.0321163, 4.9360114] },
    properties: {
      osm_key: 'boundary',
      osm_value: 'administrative',
      type: 'county',
      name: 'Chía',
      state: 'Cundinamarca',
      countrycode: 'CO',
      extent: [-74.0705049, 4.9880203, -73.9950201, 4.8833973],
    },
  },
  {
    geometry: { coordinates: [-74.025584, 4.9172798] },
    properties: {
      osm_key: 'place',
      osm_value: 'town',
      type: 'city',
      name: 'Chía',
      county: 'Chía',
      state: 'Cundinamarca',
      countrycode: 'CO',
    },
  },
]

/** `/api?q=Calle 7&layer=street&bbox=<Chía>`. */
export const CALLE_7: PhotonFeature[] = [
  street('Calle 7', -74.0254313, 4.9224377, [-74.0259186, 4.9225835, -74.0249438, 4.9222929]),
  street('Calle 7', -74.01253, 4.9185831, [-74.0151349, 4.9193269, -74.0099668, 4.9184792], {
    osm_value: 'tertiary',
  }),
  street('Calle 7 Sur', -74.0382374, 4.9093981, [-74.0447713, 4.9121269, -74.0316778, 4.9067307]),
  street('Calle 7A Sur', -74.0392669, 4.9095532, [-74.0395505, 4.9096701, -74.0389833, 4.9094363]),
]

/** `/api?q=Carrera 3A&layer=street&bbox=<Chía>`. */
export const CARRERA_3A: PhotonFeature[] = [
  street('Carrera 3A', -74.0237709, 4.9204915, [-74.0238702, 4.9207863, -74.0236717, 4.9201967]),
  street('Carrera 3A', -74.024475, 4.9177928, [-74.0246011, 4.9181524, -74.0243489, 4.9174331], {
    osm_value: 'footway',
  }),
  street(
    'Carrera 3A Este',
    -74.0217736,
    4.9139158,
    [-74.022123, 4.9149134, -74.0213994, 4.9129179],
  ),
]

/** `/reverse?lat=…&lon=…&layer=street` cerca de la esquina. */
export const AROUND_CORNER: PhotonFeature[] = [
  street('Carrera 4', -74.0234595, 4.9225486, [-74.0237473, 4.923318, -74.0232653, 4.9218089]),
  street('Calle 8', -74.0241374, 4.9226807, [-74.024792, 4.9228862, -74.023482, 4.9224775]),
  street('Calle 7', -74.0243592, 4.9219915, [-74.0249711, 4.9221742, -74.0237473, 4.9218089]),
  street('Carrera 3B', -74.0229536, 4.9230241, [-74.0229886, 4.9231794, -74.0229185, 4.9228687]),
  street('Carrera 3', -74.0227777, 4.9218403, [-74.0228684, 4.9221315, -74.0226871, 4.9215492]),
  street('Carrera 6', -74.0249581, 4.9222337, [-74.0249711, 4.9222929, -74.0249438, 4.9221742]),
  street('Carrera 3A', -74.0227831, 4.9229828, [-74.0228248, 4.9231475, -74.0227415, 4.922818]),
  street('Carrera 3 Bis', -74.0225926, 4.9229072, [-74.0226295, 4.9230574, -74.0225557, 4.9227569]),
  street('Calle 8A', -74.0224507, 4.9227011, [-74.02334, 4.9229829, -74.0215647, 4.9224094]),
  street('Calle 6', -74.0244257, 4.9210371, [-74.0251797, 4.9212878, -74.0236717, 4.9207863]),
  street('Calle 8 Bis', -74.0223498, 4.9223383, [-74.0225973, 4.9224195, -74.0221024, 4.9222571]),
  street('Calle 6A', -74.0255593, 4.9219445, [-74.026057, 4.9220989, -74.0250613, 4.921791]),
  street('Carrera 2', -74.0223789, 4.9209881, [-74.0224837, 4.9213533, -74.0222692, 4.9206223]),
  street('Calle 5A', -74.0238944, 4.9202047, [-74.02427, 4.9203298, -74.0235188, 4.9200794]),
  street('Carrera 1', -74.0219438, 4.9211212, [-74.0221359, 4.9217321, -74.0217663, 4.9205147]),
]

/** `/api?q=Edificio Mirador del Parque&bbox=<Chía>` (lugar con nombre). */
export const MIRADOR_PARQUE_POI: PhotonFeature[] = [
  {
    geometry: { coordinates: [MIRADOR_PARQUE.lng, MIRADOR_PARQUE.lat] },
    properties: {
      osm_type: 'W',
      osm_id: 1532417848,
      osm_key: 'landuse',
      osm_value: 'residential',
      type: 'locality',
      name: 'Edificio Mirador del Parque',
      district: 'Canelón',
      city: 'Chía',
      county: 'Chía',
      state: 'Cundinamarca',
      country: 'Colombia',
      countrycode: 'CO',
    },
  },
  // Un homónimo en Medellín que un proveedor sin caja podría devolver: nunca debe salir.
  {
    geometry: { coordinates: [-75.5812, 6.2442] },
    properties: {
      osm_type: 'N',
      osm_id: 7,
      name: 'Edificio Mirador del Parque',
      city: 'Medellín',
      state: 'Antioquia',
      countrycode: 'CO',
    },
  },
]
