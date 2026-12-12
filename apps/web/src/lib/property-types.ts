import type { PropertyType } from '@inmobiliaria/contracts'

/*
 * Tipos de inmueble del portal público derivados de `PROPERTY_TYPES` de contracts (solo tipos:
 * cero código en el arranque). Si contracts agrega un tipo y aquí falta, `tsc` falla (así no se
 * repite lo de "Bodega"). El orden es el de presentación en filtros.
 */
export const PORTAL_PROPERTY_TYPES = [
  'apartment',
  'house',
  'office',
  'commercial',
  'warehouse',
  'land',
] as const satisfies readonly PropertyType[]

type Missing = Exclude<PropertyType, (typeof PORTAL_PROPERTY_TYPES)[number]>
/** Falla al compilar si falta algún tipo de contracts en la lista de arriba. */
export const PORTAL_PROPERTY_TYPES_COMPLETE: [Missing] extends [never] ? true : Missing = true

/** Singular y plural en minúscula ("2 bodegas en arriendo") y plural de título (SEO). */
export const PROPERTY_TYPE_PLURALS: Record<
  PropertyType,
  { one: string; many: string; title: string }
> = {
  apartment: { one: 'apartamento', many: 'apartamentos', title: 'Apartamentos' },
  house: { one: 'casa', many: 'casas', title: 'Casas' },
  office: { one: 'oficina', many: 'oficinas', title: 'Oficinas' },
  commercial: { one: 'local comercial', many: 'locales comerciales', title: 'Locales' },
  warehouse: { one: 'bodega', many: 'bodegas', title: 'Bodegas' },
  land: { one: 'lote', many: 'lotes', title: 'Lotes' },
}
