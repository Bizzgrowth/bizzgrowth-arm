import { type DashboardStats, PROPERTY_TYPES, type PropertyType } from '@inmobiliaria/contracts'
import { Building2 } from 'lucide-react'
import { useReducedMotion } from 'motion/react'
import { useState } from 'react'
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts'
import { formatInteger } from '@/components/shared/formatters'
import { PROPERTY_TYPE_LABELS } from '@/lib/labels'
import { cn } from '@/lib/utils'
import { Panel, PanelEmpty } from './panel'

/**
 * Color FIJO por tipo (sigue a la entidad, nunca al ranking) y orden fijo de dibujo: así los
 * vecinos del anillo son los validados (ver `dashboard.css`).
 */
const TYPE_COLOR: Record<PropertyType, string> = {
  apartment: 'var(--viz-1)',
  house: 'var(--viz-2)',
  land: 'var(--viz-3)',
  commercial: 'var(--viz-4)',
  office: 'var(--viz-5)',
  warehouse: 'var(--viz-6)',
}
const DRAW_ORDER: readonly PropertyType[] = [
  'apartment',
  'house',
  'land',
  'commercial',
  'office',
  'warehouse',
]

const pctText = (n: number) => `${formatInteger(Math.round(n))} %`

/** Dona de propiedades ACTIVAS por tipo, con el total al centro y leyenda con conteo y %. */
export function PropertyDonut({ byType }: { byType: DashboardStats['properties']['byType'] }) {
  const reduce = useReducedMotion() ?? false
  const [hover, setHover] = useState<PropertyType | null>(null)
  const data = DRAW_ORDER.map((t) => ({ type: t, value: byType[t] ?? 0 })).filter(
    (d) => d.value > 0,
  )
  const total = data.reduce((n, d) => n + d.value, 0)
  const ranked = [...PROPERTY_TYPES]
    .map((t) => ({ type: t, value: byType[t] ?? 0 }))
    .filter((d) => d.value > 0)
    .sort((a, b) => b.value - a.value)
  const focus = hover ? data.find((d) => d.type === hover) : undefined

  return (
    <Panel title="Propiedades por tipo" description="Inventario activo">
      {total === 0 ? (
        <PanelEmpty
          icon={<Building2 />}
          text="Cuando publiques propiedades verás aquí su mezcla."
        />
      ) : (
        <div className="grid items-center gap-5 @md:grid-cols-[auto_minmax(0,1fr)] @md:gap-8">
          <div className="relative mx-auto size-44" aria-hidden="true">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart accessibilityLayer={false}>
                <Pie
                  data={data}
                  dataKey="value"
                  nameKey="type"
                  innerRadius="72%"
                  outerRadius="100%"
                  startAngle={90}
                  endAngle={-270}
                  paddingAngle={data.length > 1 ? 2 : 0}
                  cornerRadius={4}
                  // La dona es decorativa (aria-hidden; la leyenda es accesible): sin parada de
                  // tabulador dentro (axe aria-hidden-focus, Recharts pone tabIndex 0 al <g>).
                  rootTabIndex={-1}
                  stroke="var(--card)"
                  strokeWidth={2}
                  isAnimationActive={!reduce}
                  animationDuration={900}
                  onMouseEnter={(_, i) => setHover(data[i]?.type ?? null)}
                  onMouseLeave={() => setHover(null)}
                >
                  {data.map((d) => (
                    <Cell
                      key={d.type}
                      fill={TYPE_COLOR[d.type]}
                      fillOpacity={hover && hover !== d.type ? 0.35 : 1}
                      className="transition-[fill-opacity] duration-200"
                    />
                  ))}
                </Pie>
                <Tooltip content={() => null} />
              </PieChart>
            </ResponsiveContainer>
            <div className="pointer-events-none absolute inset-0 grid place-content-center text-center">
              <span className="font-display font-semibold text-3xl tabular-nums leading-none tracking-tight">
                {formatInteger(focus?.value ?? total)}
              </span>
              <span className="mt-1 max-w-24 truncate text-muted-foreground text-xs">
                {focus ? PROPERTY_TYPE_LABELS[focus.type] : 'activas'}
              </span>
            </div>
          </div>
          <ul className="grid gap-1">
            {ranked.map((d) => (
              <li key={d.type}>
                <button
                  type="button"
                  onMouseEnter={() => setHover(d.type)}
                  onMouseLeave={() => setHover(null)}
                  onFocus={() => setHover(d.type)}
                  onBlur={() => setHover(null)}
                  className={cn(
                    '-mx-2 flex w-[calc(100%+1rem)] items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm outline-none transition-colors hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/30',
                    hover === d.type && 'bg-accent/60',
                  )}
                >
                  <span
                    className="size-2.5 shrink-0 rounded-full"
                    style={{ background: TYPE_COLOR[d.type] }}
                  />
                  <span className="min-w-0 flex-1 truncate">{PROPERTY_TYPE_LABELS[d.type]}</span>
                  <span className="font-semibold tabular-nums">{formatInteger(d.value)}</span>
                  <span className="w-11 text-right text-muted-foreground text-xs tabular-nums">
                    {pctText((d.value / total) * 100)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Panel>
  )
}
