import type { SurveyReportRow, SurveyReports } from '@inmobiliaria/contracts'
import { MessageSquareQuote, Star } from 'lucide-react'
import { formatInteger } from '@/components/shared/formatters'
import { cn } from '@/lib/utils'

/*
 * Satisfacción de las visitas (encuesta 1–5 después de la visita realizada), dentro de los
 * reportes del período. Qué filas llegan lo decide la API (asesor: solo lo de sus citas; solo
 * lectura: solo totales). Promedio con un decimal, barra proporcional y los últimos comentarios.
 */

const avg = (n: number | null) =>
  n === null
    ? '—'
    : n.toLocaleString('es-CO', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

function Stars({ value, className }: { value: number; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-0.5', className)} aria-hidden="true">
      {[1, 2, 3, 4, 5].map((i) => (
        <Star
          key={i}
          className={cn(
            'size-3',
            i <= Math.round(value) ? 'fill-amber-400 text-amber-400' : 'text-muted-foreground/40',
          )}
        />
      ))}
    </span>
  )
}

function Ranking({ title, rows }: { title: string; rows: SurveyReportRow[] }) {
  if (rows.length === 0) return null
  return (
    <section className="grid min-w-0 content-start gap-2" aria-label={title}>
      <h4 className="font-medium text-muted-foreground text-xs">{title}</h4>
      <ul className="grid gap-1.5">
        {rows.map((r) => (
          <li
            key={r.id}
            className="grid min-w-0 gap-1 rounded-lg border bg-background/60 px-3 py-2"
          >
            <div className="flex min-w-0 items-baseline justify-between gap-3">
              <span className="truncate font-medium text-sm" title={r.name}>
                {r.name}
              </span>
              <span className="shrink-0 font-semibold text-sm tabular-nums">
                {avg(r.average)}
                <span className="sr-only"> de 5</span>
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                <span
                  className="block h-full rounded-full bg-amber-400 transition-[width] duration-500"
                  style={{ width: `${((r.average ?? 0) / 5) * 100}%` }}
                />
              </span>
              <span className="shrink-0 text-[0.6875rem] text-muted-foreground tabular-nums">
                {formatInteger(r.answered)} {r.answered === 1 ? 'respuesta' : 'respuestas'}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function SurveySummary({ surveys }: { surveys: SurveyReports }) {
  return (
    <section
      className="grid gap-3 border-t pt-4"
      aria-labelledby="survey-summary-title"
      data-testid="survey-summary"
    >
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <div className="grid gap-0.5">
          <h3 id="survey-summary-title" className="font-display font-semibold text-sm">
            Satisfacción de las visitas
          </h3>
          <p className="text-muted-foreground text-xs">
            {surveys.sent === 0
              ? 'Sin encuestas en este período. Se activan en Empleado IA › Automatizaciones.'
              : `${formatInteger(surveys.answered)} de ${formatInteger(surveys.sent)} clientes calificaron su visita`}
          </p>
        </div>
        {surveys.average !== null && (
          <p className="flex items-center gap-2">
            <span className="font-display font-semibold text-2xl tabular-nums leading-none">
              {avg(surveys.average)}
            </span>
            <span className="grid gap-0.5 text-[0.6875rem] text-muted-foreground">
              <Stars value={surveys.average} />
              promedio de 5
            </span>
          </p>
        )}
      </div>
      {(surveys.byAdvisor.length > 0 || surveys.byProperty.length > 0) && (
        <div className="grid gap-4 @2xl:grid-cols-2">
          <Ranking title="Por asesor" rows={surveys.byAdvisor} />
          <Ranking title="Por inmueble" rows={surveys.byProperty} />
        </div>
      )}
      {surveys.comments.length > 0 && (
        <section className="grid gap-2" aria-label="Últimos comentarios">
          <h4 className="flex items-center gap-1.5 font-medium text-muted-foreground text-xs">
            <MessageSquareQuote className="size-3.5" aria-hidden="true" />
            Últimos comentarios
          </h4>
          <ul className="grid gap-2 @2xl:grid-cols-2">
            {surveys.comments.map((c, i) => (
              <li
                // biome-ignore lint/suspicious/noArrayIndexKey: lista fija del reporte, sin id
                key={i}
                className="grid gap-1 rounded-lg border bg-background/60 px-3 py-2 text-sm"
              >
                <Stars value={c.rating} />
                <span className="sr-only">{c.rating} de 5:</span>
                <q className="text-pretty break-words [quotes:'«'_'»']">{c.comment}</q>
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  )
}
