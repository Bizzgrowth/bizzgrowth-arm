import {
  type GeoNearbyResult,
  NEARBY_CATEGORIES,
  NEARBY_CATEGORY_LABELS,
  type NearbyCategory,
} from '@inmobiliaria/contracts'
import {
  Bus,
  GraduationCap,
  HeartPulse,
  type LucideIcon,
  ShoppingBag,
  ShoppingCart,
  Trees,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { formatDistance, walkingMinutes } from './geo-utils'
import { NEARBY_COLORS } from './nearby-meta'

export const NEARBY_ICONS: Record<NearbyCategory, LucideIcon> = {
  transport: Bus,
  school: GraduationCap,
  supermarket: ShoppingCart,
  park: Trees,
  health: HeartPulse,
  mall: ShoppingBag,
}

type Filter = NearbyCategory | 'all'

const COLLAPSED_COUNT = 8

/**
 * Lugares cercanos agrupables por categoría, con distancia aproximada en línea recta.
 * Si el proveedor no respondió se muestra un aviso discreto (el mapa sigue funcionando).
 */
export function NearbyPlaces({
  result,
  loading,
  activeId,
  onActivate,
  approximate = false,
}: {
  result: GeoNearbyResult | undefined
  loading: boolean
  activeId: string | null
  onActivate: (id: string | null) => void
  /** Distancias medidas desde la zona (ubicación aproximada). */
  approximate?: boolean
}) {
  const [filter, setFilter] = useState<Filter>('all')
  const [expanded, setExpanded] = useState(false)
  const items = result?.items ?? []
  const counts = useMemo(() => {
    const c = new Map<NearbyCategory, number>()
    for (const i of items) c.set(i.category, (c.get(i.category) ?? 0) + 1)
    return c
  }, [items])
  const categories = NEARBY_CATEGORIES.filter((c) => counts.has(c))
  const filtered = filter === 'all' ? items : items.filter((i) => i.category === filter)
  // Con "Todos" se muestran los más cercanos; el resto con "Ver todos".
  const collapsed = filter === 'all' && !expanded && filtered.length > COLLAPSED_COUNT
  const visible = collapsed ? filtered.slice(0, COLLAPSED_COUNT) : filtered

  if (loading) {
    return (
      <div className="grid gap-2" aria-busy="true">
        <span className="sr-only">Cargando lugares cercanos…</span>
        <Skeleton className="h-8 w-2/3" />
        <div className="grid gap-2 sm:grid-cols-2">
          {Array.from({ length: 4 }, (_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: placeholders estáticos
            <Skeleton key={i} className="h-14" />
          ))}
        </div>
      </div>
    )
  }
  if (!result?.available) {
    return (
      <p className="rounded-xl border border-dashed p-4 text-center text-muted-foreground text-sm">
        Los lugares cercanos no están disponibles en este momento.
      </p>
    )
  }
  if (items.length === 0) {
    return (
      <p className="rounded-xl border border-dashed p-4 text-center text-muted-foreground text-sm">
        No encontramos lugares de interés registrados a menos de {formatDistance(result.radius)}.
      </p>
    )
  }

  return (
    <div className="grid gap-3">
      <div role="toolbar" aria-label="Filtrar lugares cercanos" className="flex flex-wrap gap-1.5">
        {(['all', ...categories] as Filter[]).map((c) => {
          const Icon = c === 'all' ? null : NEARBY_ICONS[c]
          const active = filter === c
          return (
            <button
              key={c}
              type="button"
              aria-pressed={active}
              onClick={() => setFilter(c)}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 font-medium text-xs transition-colors',
                'focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30',
                active
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'bg-card text-foreground hover:bg-accent',
              )}
            >
              {Icon && <Icon className="size-3.5" aria-hidden="true" />}
              {c === 'all' ? 'Todos' : NEARBY_CATEGORY_LABELS[c]}
              <span className={cn('tabular-nums', active ? 'opacity-80' : 'text-muted-foreground')}>
                {c === 'all' ? items.length : counts.get(c)}
              </span>
            </button>
          )
        })}
      </div>
      <ul className="grid gap-2 sm:grid-cols-2">
        {visible.map((p) => {
          const Icon = NEARBY_ICONS[p.category]
          const active = activeId === p.id
          return (
            <li key={p.id}>
              <button
                type="button"
                aria-pressed={active}
                onClick={() => onActivate(active ? null : p.id)}
                className={cn(
                  'flex w-full items-center gap-3 rounded-xl border bg-card p-3 text-left transition-colors',
                  'hover:bg-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30',
                  active && 'border-primary/60 bg-accent',
                )}
              >
                <span
                  className="flex size-9 shrink-0 items-center justify-center rounded-lg text-white"
                  style={{ backgroundColor: NEARBY_COLORS[p.category] }}
                >
                  <Icon className="size-4" aria-hidden="true" />
                </span>
                <span className="grid min-w-0 flex-1">
                  <span className="truncate font-medium text-sm">{p.name}</span>
                  <span className="truncate text-muted-foreground text-xs">{p.kind}</span>
                </span>
                <span className="grid shrink-0 text-right">
                  <span className="font-semibold text-sm tabular-nums">
                    {approximate ? '≈ ' : ''}
                    {formatDistance(p.distanceMeters)}
                  </span>
                  <span className="text-muted-foreground text-xs">
                    {walkingMinutes(p.distanceMeters)} min a pie
                  </span>
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      {collapsed && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="justify-self-start"
          onClick={() => setExpanded(true)}
        >
          Ver los {items.length} lugares
        </Button>
      )}
      <p className="text-muted-foreground text-xs">
        Distancias en línea recta{approximate ? ' desde la zona' : ''}. Datos de lugares ©
        colaboradores de OpenStreetMap.
      </p>
    </div>
  )
}
