import type { DashboardStats } from '@inmobiliaria/contracts'
import { Link } from '@tanstack/react-router'
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  Gauge,
  House,
  type LucideIcon,
  Minus,
  PhoneOff,
  Target,
  Users,
  Wallet,
} from 'lucide-react'
import { m } from 'motion/react'
import type { ReactNode } from 'react'
import { AnimatedNumber } from '@/components/shared/animated-number'
import { formatInteger, formatMoneyCompact } from '@/components/shared/formatters'
import { cn } from '@/lib/utils'
import { staggerContainer, staggerItem } from '@/motion/presets'
import { Sparkline } from './sparkline'

const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0)

/** Variación % (una cifra decimal) o null si el periodo anterior es 0. */
export function deltaPct(current: number, previous: number): number | null {
  if (previous === 0) return null
  return Math.round(((current - previous) / previous) * 1000) / 10
}

const TONES = {
  primary: 'bg-primary/10 text-primary',
  gold: 'bg-gold/20 text-gold-foreground dark:text-gold',
  success: 'bg-success/12 text-success',
  info: 'bg-info/12 text-info',
  warning: 'bg-warning/20 text-warning-foreground dark:text-warning',
} as const

/** Píldora de variación: flecha + % con color por dirección (subir es bueno). */
export function DeltaPill({ value, period }: { value: number | null; period: string }) {
  if (value === null) {
    return <span className="text-muted-foreground text-xs">Sin datos previos</span>
  }
  const Icon = value > 0 ? ArrowUpRight : value < 0 ? ArrowDownRight : Minus
  const text = `${value > 0 ? '+' : value < 0 ? '−' : ''}${formatInteger(Math.abs(Math.round(value)))} %`
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs">
      <span
        className={cn(
          'inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 font-semibold tabular-nums',
          value > 0 && 'bg-success/12 text-success',
          value < 0 && 'bg-destructive/10 text-destructive',
          value === 0 && 'bg-muted text-muted-foreground',
        )}
      >
        <Icon className="size-3" aria-hidden="true" />
        {text}
      </span>
      <span className="text-muted-foreground">{period}</span>
    </span>
  )
}

function KpiCard({
  label,
  icon: Icon,
  tone,
  value,
  foot,
  chart,
  loading,
}: {
  label: string
  icon: LucideIcon
  tone: keyof typeof TONES
  value: ReactNode
  foot: ReactNode
  chart: ReactNode
  loading: boolean
}) {
  return (
    <m.article
      variants={staggerItem}
      className="group relative flex min-w-0 flex-col overflow-hidden rounded-2xl border bg-card p-4 shadow-xs transition-[translate,box-shadow,border-color] duration-300 ease-(--ease-out-expo) hover:-translate-y-0.5 hover:border-primary/25 hover:shadow-md motion-reduce:hover:translate-y-0 sm:p-5"
    >
      {/* Brillo sutil de la marca en la esquina (decorativo). */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -top-16 -right-16 size-36 rounded-full bg-primary/6 opacity-0 blur-2xl transition-opacity duration-500 group-hover:opacity-100"
      />
      <span
        className={cn(
          'flex size-8 shrink-0 items-center justify-center rounded-lg transition-transform duration-300 ease-(--ease-spring) group-hover:scale-110 group-hover:-rotate-6',
          TONES[tone],
        )}
      >
        <Icon className="size-4" aria-hidden="true" />
      </span>
      <h3 className="mt-3 truncate font-medium text-[0.8125rem] text-muted-foreground">{label}</h3>
      <div className="mt-1 h-9">
        {loading ? (
          <span className="skeleton-surface inline-block h-8 w-20 rounded-md" />
        ) : (
          <span className="font-display font-semibold text-[1.875rem] leading-9 tracking-tight">
            {value}
          </span>
        )}
      </div>
      <div className="mt-1 line-clamp-2 min-h-8 text-xs leading-4">
        {loading ? <span className="skeleton-surface inline-block h-3 w-28 rounded" /> : foot}
      </div>
      <div className="mt-auto pt-3">
        {loading ? <span className="skeleton-surface block h-10 rounded-md opacity-60" /> : chart}
      </div>
    </m.article>
  )
}

/** Barra fina ganados/perdidos (parte de un todo, sin texto: las cifras van al lado). */
function ConversionBar({ won, lost }: { won: number; lost: number }) {
  const total = won + lost
  const wonPct = total === 0 ? 0 : (won / total) * 100
  return (
    <div className="grid h-10 content-end gap-1.5" aria-hidden="true">
      <div className="flex h-2 gap-0.5 overflow-hidden rounded-full bg-muted">
        {total > 0 && (
          <>
            <span
              className="dash-grow h-full rounded-full bg-[var(--viz-won)]"
              style={{ width: `${wonPct}%` }}
            />
            <span
              className="dash-grow h-full flex-1 rounded-full bg-[var(--viz-lost)]"
              style={{ animationDelay: '120ms' }}
            />
          </>
        )}
      </div>
      <div className="flex justify-between text-[0.6875rem] text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <span className="size-1.5 rounded-full bg-[var(--viz-won)]" />
          Ganados
        </span>
        <span className="inline-flex items-center gap-1">
          Perdidos
          <span className="size-1.5 rounded-full bg-[var(--viz-lost)]" />
        </span>
      </div>
    </div>
  )
}

/** Cuatro KPI principales: valor animado, variación y mini-gráfica de 12 semanas. */
export function KpiGrid({ stats, loading }: { stats?: DashboardStats; loading: boolean }) {
  const s = stats
  const t = s?.trends
  const apptsWeek = t?.appointments.at(-1) ?? 0
  const apptsPrev = t?.appointments.at(-2) ?? 0
  const newProps4w = t ? sum(t.properties.slice(-4)) : 0
  const closed = s ? s.leads.won + s.leads.lost : 0
  return (
    <m.section
      aria-label="Indicadores principales"
      variants={staggerContainer(0.07)}
      initial="hidden"
      animate="visible"
      className="grid grid-cols-2 gap-3 @[46rem]:grid-cols-4 sm:gap-4"
    >
      {/* Encabezado para el orden h1 → h2 → h3 (axe heading-order); sr-only no ocupa celda. */}
      <h2 className="sr-only">Indicadores principales</h2>
      <KpiCard
        label="Propiedades activas"
        icon={House}
        tone="primary"
        loading={loading}
        value={<AnimatedNumber value={s?.properties.active ?? 0} />}
        foot={
          s && (
            <span className="text-muted-foreground">
              de {formatInteger(s.properties.total)} en portafolio
              {newProps4w > 0 && (
                <span className="text-success"> · +{formatInteger(newProps4w)} nuevas</span>
              )}
            </span>
          )
        }
        chart={t && <Sparkline values={t.properties} />}
      />
      <KpiCard
        label="Leads nuevos"
        icon={Users}
        tone="gold"
        loading={loading}
        value={<AnimatedNumber value={s?.leads.newLast30d ?? 0} />}
        foot={s && <DeltaPill value={s.leads.trendPct} period="vs 30 días ant." />}
        chart={t && <Sparkline values={t.leads} />}
      />
      <KpiCard
        label="Citas esta semana"
        icon={CalendarDays}
        tone="success"
        loading={loading}
        value={<AnimatedNumber value={apptsWeek} />}
        foot={t && <DeltaPill value={deltaPct(apptsWeek, apptsPrev)} period="vs semana ant." />}
        chart={t && <Sparkline values={t.appointments} />}
      />
      <KpiCard
        label="Conversión"
        icon={Target}
        tone="info"
        loading={loading}
        value={
          s?.leads.conversionRate == null ? (
            '—'
          ) : (
            <AnimatedNumber
              value={Math.round(s.leads.conversionRate)}
              format={(n) => `${formatInteger(n)} %`}
            />
          )
        }
        foot={
          s && (
            <span className="text-muted-foreground">
              {formatInteger(s.leads.won)} ganados de {formatInteger(closed)} cerrados
            </span>
          )
        }
        chart={s && <ConversionBar won={s.leads.won} lost={s.leads.lost} />}
      />
    </m.section>
  )
}

function Metric({
  icon: Icon,
  tone,
  label,
  value,
  hint,
  loading,
  children,
}: {
  icon: LucideIcon
  tone: keyof typeof TONES
  label: string
  value: ReactNode
  hint: ReactNode
  loading: boolean
  children?: ReactNode
}) {
  return (
    <m.div variants={staggerItem} className="flex min-w-0 bg-card px-4 py-3.5">
      <div className="grid min-w-0 flex-1 gap-0.5">
        <span className="flex min-w-0 items-center gap-2 text-muted-foreground text-xs">
          <span
            className={cn(
              'flex size-6 shrink-0 items-center justify-center rounded-md',
              TONES[tone],
            )}
          >
            <Icon className="size-3.5" aria-hidden="true" />
          </span>
          <span className="truncate">{label}</span>
        </span>
        <span className="mt-1 h-7 truncate font-display font-semibold text-xl tracking-tight">
          {loading ? <span className="skeleton-surface inline-block h-5 w-20 rounded" /> : value}
        </span>
        <span className="truncate text-muted-foreground text-xs">{loading ? ' ' : hint}</span>
        {children}
      </div>
    </m.div>
  )
}

/** Métricas secundarias en una sola franja con divisores. */
export function SecondaryMetrics({ stats, loading }: { stats?: DashboardStats; loading: boolean }) {
  const s = stats
  const score = s?.leads.avgScore == null ? null : Math.round(s.leads.avgScore)
  return (
    <m.section
      aria-label="Indicadores secundarios"
      variants={staggerContainer(0.05, 0.2)}
      initial="hidden"
      animate="visible"
      className="grid grid-cols-1 gap-px overflow-hidden rounded-2xl border bg-border shadow-xs @xl:grid-cols-2 @2xl:grid-cols-4"
    >
      <Metric
        icon={Wallet}
        tone="primary"
        label="Portafolio en venta"
        loading={loading}
        value={
          s ? <AnimatedNumber value={s.properties.saleValue} format={formatMoneyCompact} /> : '—'
        }
        hint={s ? `${formatInteger(s.properties.forSale)} en venta` : ''}
      />
      <Metric
        icon={Wallet}
        tone="gold"
        label="Canon mensual"
        loading={loading}
        value={
          s ? (
            <AnimatedNumber value={s.properties.monthlyRentValue} format={formatMoneyCompact} />
          ) : (
            '—'
          )
        }
        hint={s ? `${formatInteger(s.properties.forRent)} en arriendo` : ''}
      />
      <Metric
        icon={Gauge}
        tone="info"
        label="Puntaje promedio"
        loading={loading}
        value={
          score === null ? (
            '—'
          ) : (
            <>
              <AnimatedNumber value={score} />
              <span className="font-normal font-sans text-muted-foreground text-sm">/100</span>
            </>
          )
        }
        hint="Calidad de leads"
      >
        {score !== null && (
          <span className="mt-1 h-1 overflow-hidden rounded-full bg-info/15" aria-hidden="true">
            <span
              className="dash-grow block h-full rounded-full bg-info"
              style={{ width: `${score}%` }}
            />
          </span>
        )}
      </Metric>
      <Metric
        icon={PhoneOff}
        tone="warning"
        label="Sin contactar"
        loading={loading}
        value={<AnimatedNumber value={s?.leads.uncontacted ?? 0} />}
        hint={
          <Link
            to="/leads"
            className="inline-flex items-center gap-1 rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          >
            Dar seguimiento
            <ArrowRight className="size-3" aria-hidden="true" />
          </Link>
        }
      />
    </m.section>
  )
}
