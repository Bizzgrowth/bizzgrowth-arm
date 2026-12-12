import {
  type AdvisorReportRow,
  DASHBOARD_REPORT_PERIOD_LABELS,
  DASHBOARD_REPORT_PERIODS,
  type DashboardReportMetrics,
  type DashboardReportPeriod,
  type DashboardReports,
} from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { Timer, UsersRound } from 'lucide-react'
import { useState } from 'react'
import { formatInteger } from '@/components/shared/formatters'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { initials } from '@/lib/utils'
import { reportsQueryOptions } from '../api'
import { Panel, PanelEmpty } from './panel'
import { SurveySummary } from './survey-summary'

/*
 * Reportes por asesor y período. Qué ve cada rol lo decide la API (`visibility`):
 * administrador = el equipo y cada asesor; asesor = lo suyo; solo lectura = los totales.
 * La interfaz solo muestra lo que llega.
 */

/** «12 min», «1 h 5 min», «2 d 3 h»; «—» sin respuestas medibles. */
export function formatResponse(minutes: number | null): string {
  if (minutes === null) return '—'
  if (minutes < 1) return '< 1 min'
  const total = Math.round(minutes)
  if (total < 60) return `${total} min`
  const h = Math.floor(total / 60)
  if (h < 24) return total % 60 === 0 ? `${h} h` : `${h} h ${total % 60} min`
  const d = Math.floor(h / 24)
  return h % 24 === 0 ? `${d} d` : `${d} d ${h % 24} h`
}

const dayFmt = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short' })
/** «1 nov – 30 nov» (el fin del período es exclusivo: se muestra el último día incluido). */
function rangeText(r: Pick<DashboardReports, 'from' | 'to'>): string {
  const last = new Date(Date.parse(r.to) - 1)
  return `${dayFmt.format(new Date(r.from))} – ${dayFmt.format(last)}`
}

const TITLES: Record<DashboardReports['visibility'], string> = {
  team: 'Reportes por asesor',
  own: 'Mi desempeño',
  totals: 'Reportes del equipo',
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="grid gap-0.5 rounded-xl border bg-background/60 px-3 py-2.5">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="font-display font-semibold text-xl tabular-nums leading-tight">{value}</dd>
      {hint && <dd className="text-muted-foreground text-[0.6875rem]">{hint}</dd>}
    </div>
  )
}

function TotalsStrip({ totals }: { totals: DashboardReportMetrics }) {
  return (
    <dl className="grid grid-cols-2 gap-2.5 @2xl:grid-cols-4">
      <Stat label="Leads atendidos" value={formatInteger(totals.leadsAttended)} />
      <Stat label="Citas agendadas" value={formatInteger(totals.appointmentsScheduled)} />
      <Stat label="Citas realizadas" value={formatInteger(totals.appointmentsCompleted)} />
      <Stat
        label="Respuesta típica"
        value={formatResponse(totals.medianResponseMinutes)}
        hint={
          totals.responseCount > 0 ? `${formatInteger(totals.responseCount)} respuestas` : undefined
        }
      />
    </dl>
  )
}

function Person({ row }: { row: AdvisorReportRow }) {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <Avatar className="size-8 shrink-0">
        {row.avatarUrl && <AvatarImage src={row.avatarUrl} alt="" />}
        <AvatarFallback className="text-[0.6875rem]">{initials(row.fullName)}</AvatarFallback>
      </Avatar>
      <span className="truncate font-medium text-sm">{row.fullName}</span>
    </span>
  )
}

const COLS = [
  { key: 'leads', label: 'Leads atendidos', get: (r: AdvisorReportRow) => r.leadsAttended },
  { key: 'sched', label: 'Citas agendadas', get: (r: AdvisorReportRow) => r.appointmentsScheduled },
  { key: 'done', label: 'Realizadas', get: (r: AdvisorReportRow) => r.appointmentsCompleted },
  { key: 'noshow', label: 'No asistió', get: (r: AdvisorReportRow) => r.appointmentsNoShow },
] as const

function AdvisorTable({ rows }: { rows: AdvisorReportRow[] }) {
  return (
    <>
      {/* Ancho: tabla. Angosto: una tarjeta por asesor (sin scroll lateral). */}
      <table className="hidden w-full text-sm @2xl:table">
        <thead>
          <tr className="border-b text-left text-muted-foreground text-xs">
            <th scope="col" className="py-2 pr-3 font-medium">
              Asesor
            </th>
            {COLS.map((c) => (
              <th key={c.key} scope="col" className="px-3 py-2 text-right font-medium">
                {c.label}
              </th>
            ))}
            <th scope="col" className="py-2 pl-3 text-right font-medium">
              Respuesta típica
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((r) => (
            <tr key={r.userId}>
              <td className="max-w-56 py-2.5 pr-3">
                <Person row={r} />
              </td>
              {COLS.map((c) => (
                <td key={c.key} className="px-3 py-2.5 text-right tabular-nums">
                  {formatInteger(c.get(r))}
                </td>
              ))}
              <td
                className="py-2.5 pl-3 text-right tabular-nums"
                title={r.responseCount > 0 ? `Mediana de ${r.responseCount} respuestas` : undefined}
              >
                {formatResponse(r.medianResponseMinutes)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="grid gap-3 @2xl:hidden">
        {rows.map((r) => (
          <li key={r.userId} className="grid gap-2.5 rounded-xl border bg-background/60 p-3">
            <Person row={r} />
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
              {COLS.map((c) => (
                <div key={c.key} className="flex items-baseline justify-between gap-2">
                  <dt className="text-muted-foreground">{c.label}</dt>
                  <dd className="font-semibold text-sm tabular-nums">{formatInteger(c.get(r))}</dd>
                </div>
              ))}
              <div className="col-span-2 flex items-baseline justify-between gap-2 border-t pt-1.5">
                <dt className="inline-flex items-center gap-1 text-muted-foreground">
                  <Timer className="size-3" aria-hidden="true" />
                  Respuesta típica
                </dt>
                <dd className="font-semibold text-sm tabular-nums">
                  {formatResponse(r.medianResponseMinutes)}
                </dd>
              </div>
            </dl>
          </li>
        ))}
      </ul>
    </>
  )
}

export default function AdvisorReports() {
  const [period, setPeriod] = useState<DashboardReportPeriod>('last_30d')
  const q = useQuery(reportsQueryOptions(period))
  const r = q.data

  return (
    <Panel
      title={r ? TITLES[r.visibility] : 'Reportes por asesor'}
      description={r ? rangeText(r) : 'Atención, citas y tiempos de respuesta'}
      action={
        <Select value={period} onValueChange={(v) => setPeriod(v as DashboardReportPeriod)}>
          <SelectTrigger className="h-8 w-40 text-xs" aria-label="Período del reporte">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            {DASHBOARD_REPORT_PERIODS.map((p) => (
              <SelectItem key={p} value={p}>
                {DASHBOARD_REPORT_PERIOD_LABELS[p]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      }
      className="min-h-48"
      stackAction
    >
      {q.isError && !r ? (
        <PanelEmpty icon={<UsersRound />} text="No se pudieron cargar los reportes." />
      ) : !r ? (
        <div className="grid gap-3" aria-busy="true">
          <div className="skeleton-surface h-16 rounded-xl opacity-60" />
          <div className="skeleton-surface h-24 rounded-xl opacity-60" />
        </div>
      ) : (
        <div
          className={
            q.isPlaceholderData ? 'grid gap-4 opacity-60 transition-opacity' : 'grid gap-4'
          }
        >
          <TotalsStrip totals={r.totals} />
          {r.visibility !== 'totals' &&
            (r.advisors.length > 0 ? (
              <AdvisorTable rows={r.advisors} />
            ) : (
              <PanelEmpty
                icon={<UsersRound />}
                text={
                  r.visibility === 'own'
                    ? 'Sin actividad tuya en este período.'
                    : 'Ningún asesor tuvo actividad en este período.'
                }
              />
            ))}
          <SurveySummary surveys={r.surveys} />
          <p className="text-pretty text-muted-foreground text-xs">
            Solo cuenta lo escrito desde el panel: lo que se responde desde la app de WhatsApp o del
            proveedor no se atribuye a nadie. La respuesta típica es la mediana, en minutos
            corridos.
          </p>
        </div>
      )}
    </Panel>
  )
}
