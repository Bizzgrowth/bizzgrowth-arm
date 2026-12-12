/**
 * Ubicación de las propiedades de ejemplo (por título), en el barrio real de su dirección.
 *
 * Coordenadas a nivel de barrio/cuadra aproximada: el geocodificador público (Nominatim) no
 * resuelve bien las direcciones colombianas ("Cra 43A # 9 Sur-91") y devolvía puntos genéricos
 * (p. ej. Ciudad del Río en el norte de Medellín), así que se fijaron a mano con el barrio
 * correcto; las que Nominatim sí ubicó bien se conservan. Son datos de demostración: no
 * corresponden a inmuebles reales. `exact` solo en oficinas/locales (negocios); el resto
 * `approximate` (el catálogo público muestra una zona, no el punto).
 */
export interface SeedLocation {
  lat: number
  lng: number
  precision: 'exact' | 'approximate'
}

const A = 'approximate' as const
const E = 'exact' as const

export const SEED_LOCATIONS: Readonly<Record<string, SeedLocation>> = {
  // Andina Propiedades — Valle de Aburrá y oriente antioqueño
  'Apartamento con vista en El Poblado': { lat: 6.199, lng: -75.5745, precision: A },
  'Casa campestre en Envigado': { lat: 6.1585, lng: -75.564, precision: A },
  'Apartaestudio amoblado en Laureles': { lat: 6.244483, lng: -75.589657, precision: A },
  'Apartamento familiar en Sabaneta': { lat: 6.152626, lng: -75.621221, precision: A },
  'Oficina en Ciudad del Río': { lat: 6.2228, lng: -75.5753, precision: E },
  'Local comercial en Belén': { lat: 6.2313, lng: -75.6015, precision: E },
  'Lote en Llanogrande': { lat: 6.124, lng: -75.423, precision: A },
  'Penthouse dúplex en El Poblado': { lat: 6.1955, lng: -75.56, precision: A },
  'Casa en Envigado cerca al parque': { lat: 6.170135, lng: -75.587415, precision: A },
  'Apartamento en Laureles para estrenar': { lat: 6.241, lng: -75.5985, precision: A },
  'Oficina pequeña en El Poblado': { lat: 6.2095, lng: -75.5705, precision: E },
  'Casa en Sabaneta (inactiva)': { lat: 6.153151, lng: -75.617267, precision: A },
  'Apartamento en Belén (vendido)': { lat: 6.2385, lng: -75.606, precision: A },
  'Apartamento en El Poblado (arrendado)': { lat: 6.201, lng: -75.562, precision: A },
  'Bodega comercial en Itagüí': { lat: 6.1785, lng: -75.6015, precision: E },
  'Apartamento en Manila, El Poblado': { lat: 6.209, lng: -75.568, precision: A },
  'Casa remodelada en Laureles': { lat: 6.245, lng: -75.5915, precision: A },
  'Apartamento en Envigado cerca a Viva': { lat: 6.1745, lng: -75.5835, precision: A },
  'Local en el Parque Lleras': { lat: 6.2085, lng: -75.5655, precision: E },
  'Lote en Rionegro con vista': { lat: 6.155, lng: -75.374, precision: A },
  'Apartamento en Itagüí con balcón': { lat: 6.1725, lng: -75.61, precision: A },
  // Caribe Hogar — Barranquilla y Puerto Colombia
  'Apartamento frente al mar en Puerto Colombia': { lat: 11.0215, lng: -74.932, precision: A },
  'Casa en Alto Prado': { lat: 11.004, lng: -74.807, precision: A },
  'Apartamento en Riomar': { lat: 11.0215, lng: -74.816, precision: A },
  'Apartamento amoblado en El Prado': { lat: 10.9965, lng: -74.8, precision: A },
  'Casa en Villa Country': { lat: 11.008, lng: -74.811, precision: A },
  'Oficina en el Centro Empresarial Buenavista': { lat: 11.013211, lng: -74.82762, precision: E },
  'Local en la Calle 84': { lat: 11.001159, lng: -74.819175, precision: E },
  'Lote en Caracolí': { lat: 10.938, lng: -74.8395, precision: A },
  'Apartamento en Ciudad Jardín': { lat: 10.9945, lng: -74.815, precision: A },
  'Penthouse en Riomar': { lat: 11.016, lng: -74.823, precision: A },
  'Casa en Puerto Colombia': { lat: 11.0238, lng: -74.9205, precision: A },
  'Oficina en El Prado (inactiva)': { lat: 10.999, lng: -74.804, precision: E },
  'Casa en Alto Prado (vendida)': { lat: 11.006, lng: -74.8095, precision: A },
  'Apartamento en Villa Carolina (arrendado)': { lat: 11.019, lng: -74.8205, precision: A },
  'Bodega en la Vía 40': { lat: 11.003, lng: -74.789, precision: E },
  'Apartamento en Alto Prado con balcón': { lat: 11.0025, lng: -74.8085, precision: A },
  'Casa amplia en Ciudad Jardín': { lat: 10.9935, lng: -74.816, precision: A },
  'Apartamento cerca a la playa en Puerto Colombia': { lat: 11.0195, lng: -74.9265, precision: A },
  'Local comercial en El Prado': { lat: 10.998, lng: -74.802, precision: E },
  'Lote en Puerto Colombia cerca a la vía': { lat: 11.012, lng: -74.94, precision: A },
  'Apartamento en Villa Santos': { lat: 11.005, lng: -74.823, precision: A },
}
