import type { PublicProperty } from '@inmobiliaria/contracts'
import { Archive, Bath, BedDouble, Car, Ruler } from 'lucide-react'
import { formatMoney } from '@/components/shared/formatters'
import { operationLabel } from '@/features/portal/portal-card'
import { PROPERTY_TYPE_LABELS } from '@/lib/labels'
import { formatArea } from './format'

type FactsInput = Pick<
  PublicProperty,
  'bedrooms' | 'bathrooms' | 'builtArea' | 'totalArea' | 'parkingSpots' | 'storageRooms'
>

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many)

/** Una cantidad en 0 (o sin dato) no se muestra ("0 parqueaderos" no informa). */
const count = (n: number | null) => (n ? n : null)

/** Ficha técnica (lista "Detalles"): solo los datos que la propiedad tiene. */
export function technicalSheetOf(p: PublicProperty, showPrices: boolean) {
  return [
    { label: 'Tipo', value: PROPERTY_TYPE_LABELS[p.propertyType] },
    { label: 'Operación', value: operationLabel(p) },
    { label: 'Estrato', value: p.stratum },
    {
      label: 'Administración',
      value: p.adminFee && showPrices ? `${formatMoney(p.adminFee)}/mes` : null,
    },
    { label: 'Área construida', value: formatArea(p.builtArea) },
    { label: 'Área total', value: formatArea(p.totalArea) },
    { label: 'Parqueaderos', value: count(p.parkingSpots) },
    { label: 'Depósitos', value: count(p.storageRooms) },
    { label: 'Año de construcción', value: p.yearBuilt },
    { label: 'Código', value: p.propertyCode },
  ].filter((f) => f.value !== null && f.value !== undefined && f.value !== '')
}

/**
 * Datos clave de la ficha pública: habitaciones, baños, área, parqueaderos y depósitos (cuarto útil, junto a parqueaderos). Las cantidades en 0 o sin dato NO salen ("0
 * parqueaderos" no informa nada).
 */
export function keyFactsOf(p: FactsInput) {
  const area = p.builtArea || p.totalArea
  return [
    p.bedrooms
      ? {
          icon: BedDouble,
          value: p.bedrooms,
          label: plural(p.bedrooms, 'habitación', 'habitaciones'),
        }
      : null,
    p.bathrooms
      ? { icon: Bath, value: p.bathrooms, label: plural(p.bathrooms, 'baño', 'baños') }
      : null,
    area
      ? { icon: Ruler, value: formatArea(area), label: p.builtArea ? 'construidos' : 'de lote' }
      : null,
    p.parkingSpots
      ? {
          icon: Car,
          value: p.parkingSpots,
          label: plural(p.parkingSpots, 'parqueadero', 'parqueaderos'),
        }
      : null,
    p.storageRooms
      ? {
          icon: Archive,
          value: p.storageRooms,
          label: plural(p.storageRooms, 'depósito', 'depósitos'),
        }
      : null,
  ].filter((f) => f !== null)
}

/**
 * Franja de datos clave. Flex con crecimiento (no grid fija): cada fila se reparte entera entre
 * los datos que tiene, sin celdas vacías del color del borde aunque falten datos (3, 4 o 5).
 */
export function KeyFacts({ p }: { p: FactsInput }) {
  const facts = keyFactsOf(p)
  if (facts.length === 0) return null
  return (
    <ul
      className="flex flex-wrap gap-px overflow-hidden rounded-2xl border bg-border"
      aria-label="Datos clave"
    >
      {facts.map((f) => (
        <li
          key={f.label}
          className="flex min-w-0 grow basis-[calc(50%-1px)] items-center gap-3 bg-card p-4 sm:basis-40 sm:p-5"
        >
          <f.icon className="size-6 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="grid min-w-0 leading-tight">
            <span className="truncate font-medium font-serif text-2xl tabular-nums">{f.value}</span>
            <span className="truncate text-muted-foreground text-sm">{f.label}</span>
          </span>
        </li>
      ))}
    </ul>
  )
}
