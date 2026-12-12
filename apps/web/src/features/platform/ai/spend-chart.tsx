import type { AiSpend } from '@inmobiliaria/contracts'
import { useState } from 'react'
import { SegmentedControl } from '@/components/shared/segmented-control'
import { cn } from '@/lib/utils'
import { formatTokens, formatUsd } from './format'
import { bucketLabel } from './period'

type Metric = 'cost' | 'tokens'
const metricValue = (p: AiSpend['series'][number], m: Metric) =>
  m === 'cost' ? p.costUsd : p.tokensIn + p.tokensOut

/**
 * Barras por día, semana, mes o año (HTML liviano, sin librería): alto proporcional, el punto
 * activo (puntero o teclado) muestra su valor arriba. Una tabla para lectores de pantalla repite
 * las cifras.
 */
export function SpendChart({ data }: { data: AiSpend }) {
  const [metric, setMetric] = useState<Metric>('cost')
  const [active, setActive] = useState<number | null>(null)
  const points = data.series
  const max = Math.max(...points.map((p) => metricValue(p, metric)), 0)
  const fmt = (n: number) => (metric === 'cost' ? formatUsd(n) : `${formatTokens(n)} tokens`)
  const current = active === null ? null : points[active]
  const step = Math.max(1, Math.ceil(points.length / 6))

  return (
    <div className="grid grid-cols-1 gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-h-5 text-sm tabular-nums" aria-live="polite">
          {current ? (
            <>
              <span className="font-medium">{fmt(metricValue(current, metric))}</span>
              <span className="text-muted-foreground">
                {' '}
                · {bucketLabel(current.start, data.bucket)} · {current.turns} turnos
              </span>
            </>
          ) : (
            <span className="text-muted-foreground">Pasa el cursor por una barra</span>
          )}
        </p>
        <SegmentedControl
          label="Qué mostrar"
          size="sm"
          value={metric}
          onChange={setMetric}
          options={[
            { value: 'cost', label: 'Costo' },
            { value: 'tokens', label: 'Tokens' },
          ]}
        />
      </div>
      <div className="grid grid-cols-1 gap-1.5" aria-hidden="true">
        <div className="flex h-44 items-end gap-px border-b sm:gap-1">
          {points.map((p, i) => {
            const v = metricValue(p, metric)
            const h = max > 0 ? Math.max((v / max) * 100, v > 0 ? 2 : 0) : 0
            return (
              <button
                key={p.start}
                type="button"
                tabIndex={-1}
                className="group flex h-full min-w-0 flex-1 items-end"
                onPointerEnter={() => setActive(i)}
                onPointerLeave={() => setActive(null)}
                onFocus={() => setActive(i)}
              >
                <span
                  className={cn(
                    'block w-full rounded-t-sm bg-primary/75 transition-[height,background-color] duration-300 group-hover:bg-primary',
                    active === i && 'bg-primary',
                  )}
                  style={{ height: `${h}%` }}
                />
              </button>
            )
          })}
        </div>
        <div className="flex gap-px overflow-hidden text-[0.6875rem] text-muted-foreground sm:gap-1">
          {points.map((p, i) => (
            <span key={p.start} className="min-w-0 flex-1 whitespace-nowrap text-center">
              {i % step === 0 ? bucketLabel(p.start, data.bucket) : ''}
            </span>
          ))}
        </div>
      </div>
      <table className="sr-only">
        <caption>Gasto por período</caption>
        <thead>
          <tr>
            <th>Período</th>
            <th>Costo</th>
            <th>Tokens</th>
          </tr>
        </thead>
        <tbody>
          {points.map((p) => (
            <tr key={p.start}>
              <td>{bucketLabel(p.start, data.bucket)}</td>
              <td>{formatUsd(p.costUsd)}</td>
              <td>{formatTokens(p.tokensIn + p.tokensOut)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
