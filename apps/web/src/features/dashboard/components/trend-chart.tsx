import type { DashboardStats } from '@inmobiliaria/contracts'
import { useReducedMotion } from 'motion/react'
import { useId, useState } from 'react'
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceDot,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { formatDecimal, formatInteger } from '@/components/shared/formatters'
import { SegmentedControl } from '@/components/shared/segmented-control'
import { Panel } from './panel'

type Metric = 'leads' | 'appointments'

const METRICS: Record<Metric, { label: string; unit: string; title: string }> = {
  leads: { label: 'Leads', unit: 'leads nuevos', title: 'Leads por semana' },
  appointments: { label: 'Citas', unit: 'citas', title: 'Citas por semana' },
}

const axisTick = { fill: 'var(--muted-foreground)', fontSize: 11 }
const shortDate = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short' })
const longDate = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'long' })
const toDate = (ymd: string) => new Date(`${ymd}T12:00:00`)

/** ¿El lunes `ymd` es el de la semana actual? (la última semana aún no termina). */
function isCurrentWeek(ymd: string): boolean {
  const start = toDate(ymd).getTime()
  const now = Date.now()
  return now >= start - 12 * 3_600_000 && now < start + 7 * 86_400_000
}

interface Point {
  week: string
  label: string
  value: number
}

function TrendTooltip({
  active,
  payload,
  unit,
}: {
  active?: boolean
  payload?: ReadonlyArray<{ payload?: Point }>
  unit: string
}) {
  const p = payload?.[0]?.payload
  const current = p ? isCurrentWeek(p.week) : false
  if (!active || !p) return null
  const end = toDate(p.week)
  end.setDate(end.getDate() + 6)
  return (
    <div className="grid gap-1 rounded-xl border bg-popover px-3 py-2 text-popover-foreground shadow-lg">
      <span className="font-display font-semibold text-lg tabular-nums leading-none">
        {formatInteger(p.value)}
      </span>
      <span className="flex items-center gap-1.5 text-muted-foreground text-xs">
        <span className="h-0.5 w-3 rounded-full bg-[var(--viz-line)]" aria-hidden="true" />
        {unit} · {shortDate.format(toDate(p.week))} – {shortDate.format(end)}
      </span>
      {current && <span className="text-[0.6875rem] text-muted-foreground">Semana en curso</span>}
    </div>
  )
}

/**
 * Área suave de 12 semanas (leads o citas, conmutables): una sola serie, línea de 2 px con lavado
 * en degradado, rejilla recesiva sólida, cruz vertical y tooltip; la semana en curso marcada en oro.
 */
export function TrendChart({ trends }: { trends: DashboardStats['trends'] }) {
  const [metric, setMetric] = useState<Metric>('leads')
  const reduce = useReducedMotion() ?? false
  const gid = useId()
  const meta = METRICS[metric]
  const values = trends[metric]
  const data: Point[] = trends.weeks.map((week, i) => ({
    week,
    label: shortDate.format(toDate(week)),
    value: values[i] ?? 0,
  }))
  const total = values.reduce((a, b) => a + b, 0)
  const avg = data.length ? total / data.length : 0
  const last = data.at(-1)
  const first = trends.weeks[0]

  return (
    <Panel
      title={meta.title}
      description={
        first
          ? `${formatInteger(total)} en 12 semanas · ${formatDecimal(Math.round(avg * 10) / 10)} por semana`
          : 'Últimas 12 semanas'
      }
      action={
        <SegmentedControl
          label="Serie de la gráfica"
          size="sm"
          value={metric}
          onChange={setMetric}
          options={[
            { value: 'leads', label: METRICS.leads.label },
            { value: 'appointments', label: METRICS.appointments.label },
          ]}
        />
      }
      bodyClassName="flex flex-col pt-2"
    >
      <div className="min-h-60 flex-1 sm:min-h-64" aria-hidden="true">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart
            accessibilityLayer={false}
            data={data}
            margin={{ top: 12, right: 12, left: -18, bottom: 0 }}
          >
            <defs>
              <linearGradient id={`${gid}-area`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--viz-line)" stopOpacity={0.26} />
                <stop offset="70%" stopColor="var(--viz-line)" stopOpacity={0.06} />
                <stop offset="100%" stopColor="var(--viz-line)" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke="var(--viz-grid)" />
            <XAxis
              dataKey="label"
              tick={axisTick}
              tickLine={false}
              axisLine={false}
              interval="preserveStartEnd"
              minTickGap={16}
              tickMargin={8}
            />
            <YAxis
              allowDecimals={false}
              tick={axisTick}
              tickLine={false}
              axisLine={false}
              width={44}
            />
            <Tooltip
              cursor={{ stroke: 'var(--muted-foreground)', strokeWidth: 1, strokeOpacity: 0.5 }}
              content={(p) => (
                <TrendTooltip active={p.active} payload={p.payload} unit={meta.unit} />
              )}
            />
            <Area
              key={metric}
              type="monotone"
              dataKey="value"
              stroke="var(--viz-line)"
              strokeWidth={2}
              fill={`url(#${gid}-area)`}
              dot={false}
              activeDot={{ r: 5, strokeWidth: 2, stroke: 'var(--card)', fill: 'var(--viz-line)' }}
              isAnimationActive={!reduce}
              animationDuration={900}
              animationEasing="ease-out"
            />
            {last && (
              <ReferenceDot
                x={last.label}
                y={last.value}
                r={5}
                fill="var(--viz-accent)"
                stroke="var(--card)"
                strokeWidth={2}
              />
            )}
          </AreaChart>
        </ResponsiveContainer>
      </div>
      <table className="sr-only">
        <caption>{meta.title} (últimas 12 semanas)</caption>
        <thead>
          <tr>
            <th scope="col">Semana del</th>
            <th scope="col">{meta.label}</th>
          </tr>
        </thead>
        <tbody>
          {data.map((d) => (
            <tr key={d.week}>
              <th scope="row">{longDate.format(toDate(d.week))}</th>
              <td>{d.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  )
}
