import type { AssistantUsageMonth } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { Gauge } from 'lucide-react'
import { formatInteger } from '@/components/shared/formatters'
import { QueryErrorState } from '@/components/shared/query-error-state'
import { Skeleton } from '@/components/ui/skeleton'
import { assistantUsageQuery } from './api'

/*
 * Consumo de la IA: turnos y tokens por mes en la zona horaria de la inmobiliaria. Sin
 * dinero (el contrato no trae precios). El mes actual en cifras grandes y los anteriores en una
 * tabla con una barra de turnos (una sola serie, un solo color: sin leyenda).
 */

const MONTHS = 6

const monthName = (period: string) => {
  const [y, m] = period.split('-').map(Number)
  return new Date(Date.UTC(y ?? 2000, (m ?? 1) - 1, 15)).toLocaleDateString('es-CO', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

const SOURCE_LABELS: Record<string, string> = {
  whatsapp: 'WhatsApp',
  instagram: 'Instagram',
  messenger: 'Messenger',
  test: 'Pruebas',
  summarize: 'Resúmenes de memoria',
  embeddings: 'Lectura de documentos',
  dashboard: 'Asistente del panel',
  eval: 'Evaluaciones',
  media: 'Audios, fotos y documentos',
  copilot: 'Copiloto del equipo',
  suggest: 'Respuestas sugeridas al asesor',
}

function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="grid gap-1 rounded-2xl border bg-card p-4">
      <span className="text-muted-foreground text-xs">{label}</span>
      <span className="font-semibold text-2xl tabular-nums tracking-tight">{value}</span>
      {hint && <span className="text-[0.72rem] text-muted-foreground">{hint}</span>}
    </div>
  )
}

export function UsageView() {
  const q = useQuery(assistantUsageQuery(MONTHS))
  if (q.isPending) return <Skeleton className="h-72 rounded-2xl" />
  if (q.isError) return <QueryErrorState error={q.error} onRetry={() => q.refetch()} />
  const [current, ...rest] = q.data.months
  if (!current) return null
  const max = Math.max(1, ...q.data.months.map((m) => m.turns))
  const sources = [...current.bySource].filter((s) => s.turns > 0).sort((a, b) => b.turns - a.turns)
  return (
    <div className="grid grid-cols-1 gap-5">
      <section aria-labelledby="usage-title" className="grid gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 id="usage-title" className="flex items-center gap-2 font-semibold text-sm">
            <Gauge className="size-4 text-muted-foreground" aria-hidden="true" />
            Consumo de {monthName(current.period)}
          </h3>
          <span className="text-muted-foreground text-xs">Zona horaria: {q.data.timezone}</span>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Tile
            label="Respuestas del Empleado IA"
            value={formatInteger(current.turns)}
            hint="Turnos de conversación"
          />
          <Tile
            label="Tokens leídos"
            value={formatInteger(current.tokensIn)}
            hint={`${formatInteger(current.tokensCached)} reutilizados`}
          />
          <Tile label="Tokens escritos" value={formatInteger(current.tokensOut)} />
          <Tile
            label="Respuestas de contingencia"
            value={formatInteger(current.fallbacks + current.timeouts)}
            hint="Cuando la IA no respondió a tiempo"
          />
        </div>
        {sources.length > 0 && (
          <p className="text-muted-foreground text-xs">
            Por origen:{' '}
            {sources
              .map((s) => `${SOURCE_LABELS[s.source] ?? s.source} ${formatInteger(s.turns)}`)
              .join(' · ')}
          </p>
        )}
      </section>
      <section
        aria-labelledby="usage-history"
        className="grid gap-2 rounded-2xl border bg-card p-4"
      >
        <h3 id="usage-history" className="font-semibold text-sm">
          Últimos {MONTHS} meses
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full ac-usage-table text-sm">
            <thead>
              <tr className="border-b text-left text-muted-foreground text-xs">
                <th scope="col" className="py-2 pr-3 font-medium">
                  Mes
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  Respuestas
                </th>
                <th scope="col" className="py-2 pr-3 text-right font-medium">
                  Tokens leídos
                </th>
                <th scope="col" className="py-2 text-right font-medium">
                  Tokens escritos
                </th>
              </tr>
            </thead>
            <tbody>
              {[current, ...rest].map((m: AssistantUsageMonth) => (
                <tr key={m.period} className="border-b last:border-0">
                  <th scope="row" className="py-2.5 pr-3 text-left font-normal capitalize">
                    {monthName(m.period)}
                  </th>
                  <td className="py-2.5 pr-3">
                    <span
                      className="flex items-center gap-2"
                      title={`${formatInteger(m.turns)} respuestas`}
                    >
                      <span
                        className="h-2 w-32 overflow-hidden rounded-full bg-muted"
                        aria-hidden="true"
                      >
                        <span
                          className="block h-full rounded-full bg-primary"
                          style={{ width: `${Math.round((m.turns / max) * 100)}%` }}
                        />
                      </span>
                      <span className="tabular-nums">{formatInteger(m.turns)}</span>
                    </span>
                  </td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">
                    {formatInteger(m.tokensIn)}
                  </td>
                  <td className="py-2.5 text-right tabular-nums">{formatInteger(m.tokensOut)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
