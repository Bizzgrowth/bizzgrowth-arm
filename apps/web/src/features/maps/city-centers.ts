/**
 * Centros aproximados de ciudades frecuentes: el mapa abre ahí AL INSTANTE mientras llega el
 * municipio exacto de la API (`/v1/geo/area`), que cubre cualquier otro.
 */
export const CITY_CENTERS: Record<string, [number, number]> = {
  medellin: [6.2442, -75.5812],
  envigado: [6.1759, -75.5917],
  sabaneta: [6.1515, -75.6166],
  itagui: [6.1846, -75.5991],
  bello: [6.3373, -75.5579],
  rionegro: [6.1551, -75.3737],
  bogota: [4.711, -74.0721],
  cajica: [4.9173, -74.0256],
  chia: [4.8612, -74.0602],
  zipaquira: [5.0221, -74.0048],
  cali: [3.4516, -76.532],
  barranquilla: [10.9685, -74.7813],
  cartagena: [10.391, -75.4794],
  bucaramanga: [7.1193, -73.1227],
  pereira: [4.8133, -75.6961],
}
