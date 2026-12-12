import type { PROPERTY_TYPES } from '@inmobiliaria/contracts'

type PropertyType = (typeof PROPERTY_TYPES)[number]

/** Carpeta (dentro de STORAGE_LOCAL_PATH) a la que el seed copia las fotos; se sirve en /media/seed/. */
export const SEED_MEDIA_DIR = 'seed'

/** URL pública (bajo /media) de una foto del seed, sin extensión en `name`. */
export const seedMediaUrl = (name: string) => `/media/${SEED_MEDIA_DIR}/${name}.webp`

/** Genera `prefijo-01` … `prefijo-NN` (los archivos viven en `assets/`). */
function series(prefix: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => `${prefix}-${String(i + 1).padStart(2, '0')}`)
}

const EXTERIOR_APARTAMENTO = series('apartamento-exterior', 4)
const SALA = series('apartamento-sala', 5)
const COCINA = series('apartamento-cocina', 3)
const DORMITORIO = series('apartamento-dormitorio', 4)
const BANO = series('apartamento-bano', 3)
const BALCON = series('apartamento-balcon', 2)
const EXTERIOR_CASA = series('casa-exterior', 7)
const JARDIN = series('casa-jardin', 2)
const LOCAL = series('local-comercial', 4)
const OFICINA = series('oficina', 4)
const LOTE = series('lote', 5)

/** Fotos de portada/hero de ciudad (para pantallas públicas; no se asignan a propiedades). */
export const HERO_CIUDAD = series('hero-ciudad', 3)

const pick = (pool: string[], n: number) => pool[n % pool.length] as string

/**
 * Fotos de una propiedad según su tipo: la primera (portada) es el exterior y le siguen
 * interiores coherentes. Determinista: depende solo de `n`, el orden de la propiedad dentro
 * de su tipo y tenant, sumado a un desplazamiento por tenant para que no repitan portada
 * mientras haya fotos distintas disponibles. Devuelve entre 4 y 6 URLs.
 */
export function propertyImages(type: PropertyType, n: number): string[] {
  let names: string[]
  switch (type) {
    case 'apartment':
      names = [
        pick(EXTERIOR_APARTAMENTO, n),
        pick(SALA, n),
        pick(COCINA, n),
        pick(DORMITORIO, n),
        pick(BANO, n),
        ...(n % 2 === 0 ? [pick(BALCON, n)] : []),
      ]
      break
    case 'house':
      names = [
        pick(EXTERIOR_CASA, n),
        pick(JARDIN, n),
        pick(SALA, n + 2),
        pick(COCINA, n + 1),
        pick(DORMITORIO, n + 1),
        ...(n % 2 === 1 ? [pick(BANO, n)] : []),
      ]
      break
    case 'commercial':
    // Sin fotos propias de bodega: se usan las de local comercial.
    case 'warehouse':
      names = Array.from({ length: LOCAL.length }, (_, k) => pick(LOCAL, n + k))
      break
    case 'office':
      names = Array.from({ length: OFICINA.length }, (_, k) => pick(OFICINA, n + k))
      break
    case 'land':
      names = Array.from({ length: 4 }, (_, k) => pick(LOTE, n + k))
      break
  }
  return names.map(seedMediaUrl)
}
