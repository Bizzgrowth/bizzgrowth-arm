/** Ciudades frecuentes para las preferencias del lead. */
export const LEAD_CITIES = [
  'Medellín',
  'Envigado',
  'Sabaneta',
  'Itagüí',
  'Bello',
  'Rionegro',
  'Bogotá',
  'Cali',
  'Barranquilla',
] as const

/**
 * Zonas populares por ciudad (L-2 de v1; solo Colombia). Son sugerencias: el usuario puede
 * escribir cualquier otra zona.
 */
export const POPULAR_ZONES: Record<string, readonly string[]> = {
  Medellín: [
    'El Poblado',
    'Laureles',
    'Estadio',
    'Belén',
    'Ciudad del Río',
    'Robledo',
    'Castilla',
    'Aranjuez',
    'Manrique',
    'La América',
    'Buenos Aires',
  ],
  Envigado: ['Zúñiga', 'El Portal', 'La Magnolia', 'Loma del Escobero', 'Las Vegas', 'Alcalá'],
  Sabaneta: ['Aves María', 'Las Lomitas', 'Mayorca', 'Calle Larga', 'Restrepo Naranjo'],
  Itagüí: ['Santa María', 'Suramérica', 'Ditaires', 'San Pío'],
  Bello: ['Niquía', 'Cabañas', 'Santa Ana', 'Fontidueño'],
  Rionegro: ['Llanogrande', 'San Antonio de Pereira', 'Centro', 'Fontibón'],
  Bogotá: [
    'Chapinero',
    'Usaquén',
    'Suba',
    'Engativá',
    'Fontibón',
    'Kennedy',
    'Teusaquillo',
    'Barrios Unidos',
    'Puente Aranda',
    'La Candelaria',
    'Santa Fe',
    'Bosa',
  ],
  Cali: [
    'Ciudad Jardín',
    'El Peñón',
    'Granada',
    'Versalles',
    'San Fernando',
    'Chipichape',
    'Pance',
  ],
  Barranquilla: ['El Prado', 'Altos del Prado', 'Boston', 'Riomar', 'Ciudad Jardín', 'Centro'],
}

/** Sugerencias para la ciudad elegida (sin distinguir tildes/mayúsculas). */
export function zonesFor(city: string | undefined): readonly string[] {
  if (!city) return []
  const key = Object.keys(POPULAR_ZONES).find(
    (c) => c.localeCompare(city.trim(), 'es', { sensitivity: 'base' }) === 0,
  )
  return key ? (POPULAR_ZONES[key] ?? []) : []
}
