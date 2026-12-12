import type { DashboardStats } from '@inmobiliaria/contracts'
import { m } from 'motion/react'
import { staggerContainer } from '@/motion/presets'
import { PropertyDonut } from './property-donut'
import { TrendChart } from './trend-chart'

/**
 * Gráficas con Recharts (chunk diferido, ~100 KB gz): tendencia semanal y dona por tipo.
 * El embudo, las mini-gráficas y los orígenes son HTML/SVG propios (sin Recharts).
 */
export default function DashboardCharts({ stats }: { stats: DashboardStats }) {
  return (
    <m.div
      variants={staggerContainer(0.08, 0.1)}
      initial="hidden"
      animate="visible"
      className="grid gap-4 @2xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] sm:gap-5"
    >
      <TrendChart trends={stats.trends} />
      <PropertyDonut byType={stats.properties.byType} />
    </m.div>
  )
}
