import { type DashboardStats, LEAD_STATUSES, type LeadStatus } from '@inmobiliaria/contracts'
import { ChevronRight, Filter } from 'lucide-react'
import { formatInteger } from '@/components/shared/formatters'
import { SimpleTooltip } from '@/components/ui/tooltip'
import { LEAD_STATUS_LABELS } from '@/lib/labels'
import { cn } from '@/lib/utils'
import { Panel, PanelEmpty } from './panel'

/** Etapas del proceso (orden ordinal) → paso de la rampa azul; ganado y perdido aparte. */
const PIPELINE = ['new', 'qualified', 'contacted', 'interested', 'negotiating', 'won'] as const

/** Color del estado en el embudo (lo reutilizan los leads recientes para su punto). */
export function statusFill(status: LeadStatus): { bg: string; ink: string } {
  if (status === 'won') return { bg: 'var(--viz-won)', ink: 'var(--viz-won-ink)' }
  if (status === 'lost') return { bg: 'var(--viz-lost)', ink: 'var(--viz-lost-ink)' }
  const step = LEAD_STATUSES.indexOf(status) + 1
  return { bg: `var(--viz-seq-${step})`, ink: `var(--viz-seq-ink-${step})` }
}

const pctText = (n: number) => `${formatInteger(Math.round(n))} %`

/**
 * Embudo de leads: UNA barra segmentada (alta, 28 px) con la parte de cada estado, leyenda con
 * conteos y % y la conversión entre etapas (cuántos de los que llegaron a una etapa llegaron a
 * la siguiente). Los perdidos no tienen etapa conocida: quedan fuera de esa cuenta.
 */
export function LeadFunnel({ stats }: { stats: DashboardStats }) {
  const by = stats.leads.byStatus
  const total = LEAD_STATUSES.reduce((n, s) => n + (by[s] ?? 0), 0)
  const parts = LEAD_STATUSES.map((s) => ({ status: s, value: by[s] ?? 0 })).filter(
    (p) => p.value > 0,
  )
  // Llegaron a la etapa k = los que están en k o más adelante (sin perdidos).
  const reached = PIPELINE.map((_, k) => PIPELINE.slice(k).reduce((n, s) => n + (by[s] ?? 0), 0))
  const steps = PIPELINE.slice(1).map((s, i) => ({
    from: PIPELINE[i] ?? 'new',
    to: s,
    pct: (reached[i] ?? 0) === 0 ? null : ((reached[i + 1] ?? 0) / (reached[i] ?? 1)) * 100,
  }))
  const summary = parts
    .map((p) => `${LEAD_STATUS_LABELS[p.status]}: ${p.value} (${pctText((p.value / total) * 100)})`)
    .join(', ')

  return (
    <Panel
      title="Embudo de leads"
      description={
        total > 0
          ? `${formatInteger(total)} leads · ${formatInteger(total - (by.won ?? 0) - (by.lost ?? 0))} en proceso`
          : 'Cómo avanzan tus leads por el proceso comercial'
      }
      action={
        (by.lost ?? 0) > 0 && (
          <span className="mt-1 mr-2 inline-flex items-center gap-1.5 rounded-full bg-muted px-2 py-0.5 text-muted-foreground text-xs">
            <span className="size-1.5 rounded-full bg-[var(--viz-lost)]" />
            {formatInteger(by.lost ?? 0)} perdidos
          </span>
        )
      }
    >
      {total === 0 ? (
        <PanelEmpty icon={<Filter />} text="Aún no hay leads en el embudo." />
      ) : (
        <div className="grid gap-5">
          <div role="img" aria-label={`Leads por estado. ${summary}`} className="flex h-7 gap-0.5">
            {parts.map((p, i) => {
              const share = (p.value / total) * 100
              const c = statusFill(p.status)
              return (
                <SimpleTooltip
                  key={p.status}
                  label={`${LEAD_STATUS_LABELS[p.status]}: ${formatInteger(p.value)} (${pctText(share)})`}
                >
                  <span
                    // biome-ignore lint/a11y/noNoninteractiveTabindex: foco para ver el detalle por teclado
                    tabIndex={0}
                    className="dash-grow flex h-full min-w-1 items-center overflow-hidden rounded-[4px] px-2 font-semibold text-[0.6875rem] tabular-nums outline-none transition-[filter] hover:brightness-110 focus-visible:ring-[3px] focus-visible:ring-ring/40"
                    style={{
                      flexGrow: p.value,
                      flexBasis: 0,
                      background: c.bg,
                      color: c.ink,
                      animationDelay: `${i * 60}ms`,
                    }}
                  >
                    {/* Solo si cabe con aire: en angosto desde 16 %, en ancho desde 9 %. */}
                    {share >= 9 && (
                      <span className={cn('whitespace-nowrap', share < 16 && 'hidden @2xl:inline')}>
                        {pctText(share)}
                      </span>
                    )}
                  </span>
                </SimpleTooltip>
              )
            })}
          </div>

          <ul className="grid grid-cols-2 gap-x-6 gap-y-2.5 @lg:grid-cols-4 @4xl:grid-cols-7">
            {LEAD_STATUSES.map((s) => (
              <li key={s} className="flex min-w-0 items-center gap-2 text-sm">
                <span
                  className="size-2.5 shrink-0 rounded-[3px]"
                  style={{ background: statusFill(s).bg }}
                />
                <span className="truncate text-muted-foreground">{LEAD_STATUS_LABELS[s]}</span>
                <span className="ml-auto font-semibold tabular-nums">
                  {formatInteger(by[s] ?? 0)}
                </span>
              </li>
            ))}
          </ul>

          <div className="grid gap-2 border-t pt-4">
            <p className="font-medium text-muted-foreground text-xs">Conversión entre etapas</p>
            <ol className="flex flex-wrap gap-2">
              {steps.map((st) => (
                <li
                  key={st.to}
                  className="inline-flex items-center gap-1 rounded-full border bg-background/60 py-1 pr-2.5 pl-2 text-xs"
                >
                  <span className="text-muted-foreground">{LEAD_STATUS_LABELS[st.from]}</span>
                  <ChevronRight className="size-3 text-muted-foreground" aria-hidden="true" />
                  <span className="text-muted-foreground">{LEAD_STATUS_LABELS[st.to]}</span>
                  <span className="ml-1 font-semibold tabular-nums">
                    {st.pct === null ? '—' : pctText(st.pct)}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        </div>
      )}
    </Panel>
  )
}
