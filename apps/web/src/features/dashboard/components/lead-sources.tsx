import { type DashboardStats, LEAD_SOURCES } from '@inmobiliaria/contracts'
import { Radio } from 'lucide-react'
import { formatInteger } from '@/components/shared/formatters'
import { LEAD_SOURCE_LABELS } from '@/lib/labels'
import { Panel, PanelEmpty } from './panel'

/**
 * Origen de los leads: lista de medidores ordenada de mayor a menor, un solo tono (las
 * categorías son nominales: el largo de la barra ya dice cuánto, el color no lo repite).
 */
export function LeadSources({ bySource }: { bySource: DashboardStats['leads']['bySource'] }) {
  const rows = LEAD_SOURCES.map((s) => ({ source: s, value: bySource[s] ?? 0 }))
    .filter((r) => r.value > 0)
    .sort((a, b) => b.value - a.value)
  const total = rows.reduce((n, r) => n + r.value, 0)
  const max = rows[0]?.value ?? 1
  return (
    <Panel title="Origen de los leads" description="Por qué canal llegan tus clientes">
      {total === 0 ? (
        <PanelEmpty icon={<Radio />} text="Todavía no hay leads registrados." />
      ) : (
        <ul className="grid gap-3.5">
          {rows.map((r, i) => (
            <li key={r.source} className="grid gap-1.5">
              <div className="flex items-baseline gap-2 text-sm">
                <span className="min-w-0 flex-1 truncate">{LEAD_SOURCE_LABELS[r.source]}</span>
                <span className="font-semibold tabular-nums">{formatInteger(r.value)}</span>
                <span className="w-10 text-right text-muted-foreground text-xs tabular-nums">
                  {formatInteger(Math.round((r.value / total) * 100))} %
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                <div
                  className="dash-grow h-full rounded-full bg-[var(--viz-1)]"
                  style={{ width: `${(r.value / max) * 100}%`, animationDelay: `${i * 70}ms` }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}
