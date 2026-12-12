import { useId } from 'react'
import { cn } from '@/lib/utils'

const W = 120
const H = 40
const PAD = 4

/** Puntos de una serie escalada al lienzo (mínimo 0, para no exagerar variaciones chicas). */
export function sparkPoints(values: readonly number[]): { x: number; y: number }[] {
  if (values.length === 0) return []
  const max = Math.max(...values, 1)
  const step = values.length > 1 ? W / (values.length - 1) : 0
  return values.map((v, i) => ({ x: i * step, y: PAD + (H - 2 * PAD) * (1 - v / max) }))
}

/** Curva suave (Catmull-Rom → Bézier) que nunca sobrepasa los puntos en vertical. */
function smoothPath(pts: { x: number; y: number }[]): string {
  const [first, ...rest] = pts
  if (!first) return ''
  let d = `M${first.x},${first.y}`
  rest.forEach((p, i) => {
    const p0 = pts[i - 1] ?? pts[i] ?? p
    const p1 = pts[i] ?? p
    const p2 = p
    const p3 = pts[i + 2] ?? p
    const c1x = p1.x + (p2.x - p0.x) / 6
    const c2x = p2.x - (p3.x - p1.x) / 6
    const clamp = (y: number) => Math.min(Math.max(y, Math.min(p1.y, p2.y)), Math.max(p1.y, p2.y))
    const c1y = clamp(p1.y + (p2.y - p0.y) / 6)
    const c2y = clamp(p2.y - (p3.y - p1.y) / 6)
    d += ` C${c1x},${c1y} ${c2x},${c2y} ${p2.x},${p2.y}`
  })
  return d
}

/**
 * Mini-gráfica de tendencia (12 semanas) para los KPI: línea de 2 px en el tono de
 * de-énfasis con lavado suave y la semana en curso marcada con un punto de acento.
 * Decorativa (`aria-hidden`): el valor y la variación están en texto en la tarjeta.
 */
export function Sparkline({
  values,
  className,
  tone = 'var(--viz-line)',
}: {
  values: readonly number[]
  className?: string
  /** Color de la línea (token CSS). */
  tone?: string
}) {
  const id = useId()
  const pts = sparkPoints(values)
  const last = pts.at(-1)
  if (!last || pts.length < 2) return null
  const line = smoothPath(pts)
  const area = `${line} L${W},${H} L0,${H} Z`
  return (
    <div className={cn('relative h-10 w-full', className)} aria-hidden="true">
      <svg
        aria-hidden="true"
        focusable="false"
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className="size-full overflow-visible"
      >
        <defs>
          <linearGradient id={`${id}-fill`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={tone} stopOpacity={0.22} />
            <stop offset="100%" stopColor={tone} stopOpacity={0} />
          </linearGradient>
        </defs>
        <g className="dash-reveal">
          <path d={area} fill={`url(#${id}-fill)`} />
          <path
            d={line}
            fill="none"
            stroke={tone}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </g>
      </svg>
      <span
        className="absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--viz-accent)] ring-2 ring-card"
        style={{ left: `${(last.x / W) * 100}%`, top: `${(last.y / H) * 100}%` }}
      />
    </div>
  )
}
