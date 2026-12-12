import type { ProcessLog } from '@inmobiliaria/contracts'
import { Clock, FileSearch, Phone } from 'lucide-react'
import { memo, useMemo } from 'react'
import { formatDateTime, formatPhone, formatRelative } from '@/components/shared/formatters'
import { RowActionsMenu } from '@/components/shared/row-actions-menu'
import { useVirtualTableRows } from '@/components/shared/use-virtual-table-rows'
import { ActionContextMenu, tidyEntries } from '@/components/ui/action-menu'
import { Badge } from '@/components/ui/badge'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { cn } from '@/lib/utils'
import { statusLabel, statusVariant, stepLabel } from './api'

/**
 * Tabla de registros del pipeline: filas memoizadas (la actualización cada 10 s solo
 * vuelve a pintar las que cambian, gracias a que React Query conserva los objetos iguales) y
 * virtualizadas desde 60 filas (la API devuelve hasta 200).
 */
export function ProcessLogsTable({
  logs,
  onSelect,
}: {
  logs: ProcessLog[]
  onSelect: (log: ProcessLog) => void
}) {
  // Agrupa visualmente los pasos de un mismo mensaje entrante (bandas alternas).
  const bands = useMemo(() => {
    const out: number[] = []
    let band = 0
    let prev: string | null = null
    for (const l of logs) {
      const key = l.whatsappMsgId ?? l.id
      if (key !== prev) band += 1
      prev = key
      out.push(band)
    }
    return out
  }, [logs])
  const { anchor, rows, padTop, padBottom, measure } = useVirtualTableRows<HTMLTableSectionElement>(
    { count: logs.length, estimateSize: 47 },
  )
  const indexes = rows ? rows.map((r) => r.index) : logs.map((_, i) => i)

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Hora</TableHead>
          <TableHead>Teléfono</TableHead>
          <TableHead>Paso</TableHead>
          <TableHead>Estado</TableHead>
          <TableHead className="text-right">Duración</TableHead>
          <TableHead className="w-10">
            <span className="sr-only">Acciones</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody ref={anchor}>
        {padTop > 0 && (
          // biome-ignore lint/a11y/noAriaHiddenOnFocusable: fila espaciadora vacía (no enfocable)
          <tr aria-hidden="true">
            <td colSpan={6} style={{ height: padTop, padding: 0 }} />
          </tr>
        )}
        {indexes.map((i) => {
          const log = logs[i]
          if (!log) return null
          return (
            <LogRow
              key={log.id}
              log={log}
              index={i}
              striped={(bands[i] ?? 0) % 2 === 0}
              onSelect={onSelect}
              measure={measure}
            />
          )
        })}
        {padBottom > 0 && (
          // biome-ignore lint/a11y/noAriaHiddenOnFocusable: fila espaciadora vacía (no enfocable)
          <tr aria-hidden="true">
            <td colSpan={6} style={{ height: padBottom, padding: 0 }} />
          </tr>
        )}
      </TableBody>
    </Table>
  )
}

const LogRow = memo(function LogRow({
  log: l,
  index,
  striped,
  onSelect,
  measure,
}: {
  log: ProcessLog
  index: number
  striped: boolean
  onSelect: (log: ProcessLog) => void
  measure: ((node: HTMLTableRowElement | null) => void) | undefined
}) {
  const entries = tidyEntries([
    {
      type: 'item',
      id: 'detail',
      icon: <FileSearch />,
      label: 'Ver detalle',
      onSelect: () => onSelect(l),
    },
  ])
  return (
    <ActionContextMenu entries={entries}>
      <TableRow
        ref={measure}
        data-index={index}
        tabIndex={0}
        aria-label={`${stepLabel(l.step)} · ${statusLabel(l.status)} · ver detalle`}
        // El «⋯» y su menú (un portal hijo) no abren además el detalle de la fila.
        onClick={(e) => {
          const t = e.target
          if (t instanceof Element && e.currentTarget.contains(t) && !t.closest('button'))
            onSelect(l)
        }}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            onSelect(l)
          }
        }}
        className={cn(
          'cursor-pointer outline-none focus-visible:bg-accent',
          striped && 'bg-muted/25',
        )}
      >
        <TableCell className="text-muted-foreground text-xs">
          <span className="flex items-center gap-1.5" title={formatDateTime(l.loggedAt)}>
            <Clock className="size-3.5" aria-hidden="true" />
            {formatRelative(l.loggedAt)}
          </span>
        </TableCell>
        <TableCell className="text-xs tabular-nums">
          <span className="flex items-center gap-1.5">
            <Phone className="size-3.5 text-muted-foreground" aria-hidden="true" />
            {formatPhone(l.phone)}
          </span>
        </TableCell>
        <TableCell className="font-medium">{stepLabel(l.step)}</TableCell>
        <TableCell>
          <Badge variant={statusVariant(l.status)}>{statusLabel(l.status)}</Badge>
        </TableCell>
        <TableCell
          className={cn(
            'text-right text-xs tabular-nums',
            (l.durationMs ?? 0) > 5000 && 'font-medium text-warning-foreground dark:text-warning',
          )}
        >
          {l.durationMs === null ? '—' : `${l.durationMs} ms`}
        </TableCell>
        <TableCell className="w-10 py-1 pr-2 pl-0">
          <RowActionsMenu entries={entries} label={`Acciones del registro ${stepLabel(l.step)}`} />
        </TableCell>
      </TableRow>
    </ActionContextMenu>
  )
})
