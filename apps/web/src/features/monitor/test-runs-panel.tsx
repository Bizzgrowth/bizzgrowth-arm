import type { TestRun } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { CheckCircle2, CircleDashed, FlaskConical, Timer, XCircle } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { formatDateTime, formatRelative } from '@/components/shared/formatters'
import { QueryErrorState } from '@/components/shared/query-error-state'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { Skeleton } from '@/components/ui/skeleton'
import { MONITOR_TEST_RUN_STATUS_LABELS } from '@/lib/labels'
import { cn } from '@/lib/utils'
import { ease, listItem } from '@/motion/presets'
import { testRunsQuery } from './api'

const STATUS = {
  running: { label: MONITOR_TEST_RUN_STATUS_LABELS.running, variant: 'soft', icon: CircleDashed },
  passed: { label: MONITOR_TEST_RUN_STATUS_LABELS.passed, variant: 'success', icon: CheckCircle2 },
  failed: { label: MONITOR_TEST_RUN_STATUS_LABELS.failed, variant: 'destructive', icon: XCircle },
  error: { label: MONITOR_TEST_RUN_STATUS_LABELS.error, variant: 'warning', icon: XCircle },
} as const

function RunRow({ run }: { run: TestRun }) {
  const meta = (run.status && STATUS[run.status]) || STATUS.running
  const total = run.totalTests ?? 0
  const passed = run.passedTests ?? 0
  const failed = run.failedTests ?? 0
  const passRatio = total ? passed / total : 0
  const failRatio = total ? failed / total : 0
  return (
    <m.li
      layout
      variants={listItem}
      initial="hidden"
      animate="visible"
      exit="exit"
      className="grid gap-3 px-5 py-4 sm:grid-cols-[1fr_14rem_auto] sm:items-center"
    >
      <div className="flex min-w-0 items-center gap-3">
        <span
          className={cn(
            'flex size-9 shrink-0 items-center justify-center rounded-xl',
            run.status === 'passed' && 'bg-success/12 text-success',
            (run.status === 'failed' || run.status === 'error') &&
              'bg-destructive/10 text-destructive',
            (run.status === 'running' || !run.status) && 'bg-primary/10 text-primary',
          )}
        >
          <meta.icon
            className={cn('size-4.5', run.status === 'running' && 'animate-spin')}
            aria-hidden="true"
          />
        </span>
        <div className="grid min-w-0">
          <p className="flex flex-wrap items-center gap-2 font-medium text-sm">
            <span title={formatDateTime(run.startedAt)}>{formatRelative(run.startedAt)}</span>
            <Badge variant={meta.variant}>{meta.label}</Badge>
          </p>
          <p className="text-muted-foreground text-xs">
            {run.triggeredBy === 'manual' ? 'Ejecución manual' : 'Programada (cron)'}
            {run.durationMs !== null && (
              <>
                {' · '}
                <Timer className="inline size-3" aria-hidden="true" />{' '}
                {(run.durationMs / 1000).toFixed(1).replace('.', ',')} s
              </>
            )}
          </p>
        </div>
      </div>
      <div className="grid gap-1.5">
        <div
          className="flex h-2 overflow-hidden rounded-full bg-muted"
          role="img"
          aria-label={`${passed} de ${total} pruebas superadas, ${failed} con fallo`}
        >
          <m.div
            className="h-full w-full origin-left bg-success"
            style={{ flexBasis: `${passRatio * 100}%`, flexShrink: 0 }}
            initial={{ scaleX: 0 }}
            animate={{ scaleX: 1 }}
            transition={{ duration: 0.8, ease: ease.outExpo }}
          />
          <m.div
            className="h-full origin-left bg-destructive"
            style={{ flexBasis: `${failRatio * 100}%`, flexShrink: 0 }}
            initial={{ scaleX: 0 }}
            animate={{ scaleX: 1 }}
            transition={{ duration: 0.8, delay: 0.2, ease: ease.outExpo }}
          />
        </div>
        <p className="text-muted-foreground text-xs tabular-nums">
          {passed}/{total} superadas{failed > 0 ? ` · ${failed} fallidas` : ''}
        </p>
      </div>
      <span className="hidden text-right font-display font-semibold text-lg tabular-nums sm:block">
        {total ? `${Math.round(passRatio * 100)} %` : '—'}
      </span>
    </m.li>
  )
}

/** Historial de ejecuciones de la batería de pruebas del agente. */
export function TestRunsPanel({ autoRefresh }: { autoRefresh: boolean }) {
  const runs = useQuery(testRunsQuery(autoRefresh))
  return (
    <Card className="gap-0 py-0">
      {runs.isPending ? (
        <div className="grid gap-2 p-4">
          {Array.from({ length: 5 }, (_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: placeholders estáticos
            <Skeleton key={i} className="h-16" />
          ))}
        </div>
      ) : runs.isError ? (
        <QueryErrorState error={runs.error} onRetry={() => void runs.refetch()} />
      ) : runs.data.length === 0 ? (
        <EmptyState
          icon={FlaskConical}
          title="Sin ejecuciones de pruebas"
          description="Las pruebas automáticas del Empleado IA aparecerán aquí cuando se ejecuten."
        />
      ) : (
        <ul className="divide-y">
          <AnimatePresence initial={false}>
            {runs.data.map((r) => (
              <RunRow key={r.id} run={r} />
            ))}
          </AnimatePresence>
        </ul>
      )}
    </Card>
  )
}
