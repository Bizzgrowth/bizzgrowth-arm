import type { DataImport } from '@inmobiliaria/contracts'
import { Link } from '@tanstack/react-router'
import { CheckCircle2, Download, Loader2, OctagonX, RotateCcw, XCircle } from 'lucide-react'
import { m } from 'motion/react'
import { useEffect, useRef } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { toast } from '@/lib/toast'
import { downloadFile, isActive, rejectionsPath, useCancelImport, useRefreshEntity } from '../api'
import { ENTITY_COPY } from '../search'
import { STATUS_LABEL } from './recent-imports'
import { Stat } from './stat'

const n = (v: number) => v.toLocaleString('es-CO')

/** Paso 4: progreso en segundo plano (se consulta cada 1,5 s) y resultado final. */
export function ResultStep({ imp, onRestart }: { imp: DataImport; onRestart: () => void }) {
  const cancel = useCancelImport(imp.id)
  const refresh = useRefreshEntity()
  const copy = ENTITY_COPY[imp.entity]
  const running = isActive(imp)
  const pct = imp.totalRows ? Math.round((imp.processedRows / imp.totalRows) * 100) : 0
  const st = STATUS_LABEL[imp.status]
  const wasRunning = useRef(running)

  // Al terminar mientras se miraba: los listados de la entidad se recargan.
  useEffect(() => {
    if (wasRunning.current && !running) refresh(imp.entity)
    wasRunning.current = running
  }, [running, imp.entity, refresh])

  const Icon = running
    ? Loader2
    : imp.status === 'completed'
      ? CheckCircle2
      : imp.status === 'failed'
        ? XCircle
        : OctagonX
  const title = running
    ? imp.status === 'queued'
      ? 'En cola: empieza en unos segundos'
      : `Importando ${copy.plural}…`
    : imp.status === 'completed'
      ? 'Importación terminada'
      : imp.status === 'failed'
        ? 'La importación no terminó'
        : 'Importación cancelada'

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center gap-3">
          <Icon
            className={
              running
                ? 'size-6 animate-spin text-primary'
                : imp.status === 'completed'
                  ? 'size-6 text-success'
                  : 'size-6 text-destructive'
            }
            aria-hidden="true"
          />
          <CardTitle className="text-lg">{title}</CardTitle>
          <Badge variant={st.variant}>{st.label}</Badge>
        </div>
        <CardDescription>
          {imp.fileName} · {n(imp.totalRows)} filas
          {running && ' · puedes salir de esta pantalla: la importación sigue en segundo plano.'}
        </CardDescription>
      </CardHeader>

      <div className="grid gap-2 px-5">
        <div
          role="progressbar"
          aria-label="Progreso de la importación"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          aria-valuetext={`${n(imp.processedRows)} de ${n(imp.totalRows)} filas`}
          className="h-2.5 overflow-hidden rounded-full bg-muted"
        >
          <m.div
            className="h-full rounded-full bg-primary"
            initial={false}
            animate={{ width: `${pct}%` }}
            transition={{ duration: 0.6, ease: [0.33, 1, 0.68, 1] }}
          />
        </div>
        <p className="text-muted-foreground text-sm tabular-nums" aria-live="polite">
          {n(imp.processedRows)} de {n(imp.totalRows)} filas procesadas ({pct} %)
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 px-5 md:grid-cols-4">
        <Stat label="Creados" value={n(imp.result.created)} tone="success" />
        <Stat label="Actualizados" value={n(imp.result.updated)} />
        <Stat label="Omitidos (ya existían)" value={n(imp.result.skipped)} />
        <Stat
          label="Rechazados"
          value={n(imp.result.rejected)}
          tone={imp.result.rejected ? 'destructive' : 'default'}
        />
      </div>

      {imp.error && (
        <p
          role="alert"
          className="mx-5 rounded-lg bg-destructive/10 px-3 py-2 text-destructive text-sm"
        >
          {imp.error}
        </p>
      )}
      {imp.cancelRequested && running && (
        <p className="mx-5 text-muted-foreground text-sm">
          Cancelación pedida: se detiene al terminar el lote actual.
        </p>
      )}

      <CardFooter className="flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
        {running ? (
          <Button
            variant="outline"
            className="w-full sm:w-auto"
            disabled={cancel.isPending || imp.cancelRequested}
            onClick={() => cancel.mutate()}
          >
            Cancelar importación
          </Button>
        ) : (
          <>
            {imp.result.rejected > 0 && (
              <Button
                variant="outline"
                className="w-full sm:w-auto"
                onClick={() =>
                  void downloadFile(rejectionsPath(imp.id), 'filas-rechazadas.csv').catch(() =>
                    toast.error('No se pudo descargar el archivo'),
                  )
                }
              >
                <Download aria-hidden="true" />
                Filas rechazadas (CSV)
              </Button>
            )}
            <Button variant="outline" className="w-full sm:w-auto" onClick={onRestart}>
              <RotateCcw aria-hidden="true" />
              Importar otro archivo
            </Button>
            <Button asChild className="w-full sm:w-auto">
              <Link to={copy.listPath}>Ver {copy.plural}</Link>
            </Button>
          </>
        )}
      </CardFooter>
    </Card>
  )
}
