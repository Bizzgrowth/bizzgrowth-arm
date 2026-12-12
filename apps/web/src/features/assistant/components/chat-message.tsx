import { AlertCircle, Code2, Sparkles } from 'lucide-react'
import { m } from 'motion/react'
import { formatTime } from '@/components/shared/formatters'
import {
  APPOINTMENT_STATUS_LABELS,
  ESCALATION_CATEGORY_LABELS,
  ESCALATION_ORIGIN_LABELS,
  ESCALATION_PRIORITY_LABELS,
  ESCALATION_STATUS_LABELS,
  escalationReasonLabel,
  LEAD_SOURCE_LABELS,
  LEAD_STATUS_LABELS,
  LEAD_URGENCY_LABELS,
  OPERATION_LABELS,
  PROPERTY_STATUS_LABELS,
  PROPERTY_TYPE_LABELS,
  ROLE_LABELS,
} from '@/lib/labels'
import { cn } from '@/lib/utils'

/** Mensajes del asistente IA: burbujas, tabla de resultados, SQL plegable e indicador. */

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  sql?: string | null
  columns?: string[]
  rows?: Record<string, unknown>[]
  error?: boolean
  createdAt: string
}

/** `status` es ambiguo entre tablas; sus códigos no se pisan, así que se unen los mapas. */
const STATUS_CELL_LABELS: Readonly<Record<string, string>> = {
  ...PROPERTY_STATUS_LABELS,
  ...LEAD_STATUS_LABELS,
  ...APPOINTMENT_STATUS_LABELS,
  ...ESCALATION_STATUS_LABELS,
}

/** Columnas del resultado SQL cuyos valores son códigos de enum → etiqueta en español. */
const COLUMN_LABELS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  status: STATUS_CELL_LABELS,
  operation_type: OPERATION_LABELS,
  property_type: PROPERTY_TYPE_LABELS,
  source: LEAD_SOURCE_LABELS,
  priority: ESCALATION_PRIORITY_LABELS,
  origin: ESCALATION_ORIGIN_LABELS,
  problem_category: ESCALATION_CATEGORY_LABELS,
  urgency: LEAD_URGENCY_LABELS,
  role: ROLE_LABELS,
}

const MAX_ROWS = 50
let numberFormat: Intl.NumberFormat | null = null

const cell = (v: unknown, column?: string) => {
  if (v === null || v === undefined) return '—'
  if (typeof v === 'number') {
    numberFormat ??= new Intl.NumberFormat('es-CO')
    return numberFormat.format(v)
  }
  if (typeof v === 'object') return JSON.stringify(v)
  const text = String(v)
  const col = column?.toLowerCase()
  if (col === 'reason') return escalationReasonLabel(text)
  const map = col ? COLUMN_LABELS[col] : undefined
  return map && Object.hasOwn(map, text) ? (map[text] ?? text) : text
}

/** Avatar del asistente (mismo en mensajes, indicador y cabecera). */
export function AssistantAvatar({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'grid size-7 shrink-0 place-items-center rounded-full bg-primary/10 text-primary ring-1 ring-primary/15',
        className,
      )}
      aria-hidden="true"
    >
      <Sparkles className="size-3.5" />
    </span>
  )
}

function ResultTable({ columns, rows }: { columns: string[]; rows: Record<string, unknown>[] }) {
  return (
    <div className="grid min-w-0 overflow-hidden rounded-xl border bg-background/60">
      <div className="max-h-60 overflow-auto overscroll-contain">
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-[1] bg-muted/95 backdrop-blur">
            <tr>
              {columns.map((c) => (
                <th
                  key={c}
                  scope="col"
                  className="whitespace-nowrap px-2.5 py-1.5 text-left font-medium text-muted-foreground"
                >
                  {c.replaceAll('_', ' ')}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, MAX_ROWS).map((r, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: filas de resultado sin id
              <tr key={i} className="border-t transition-colors hover:bg-muted/40">
                {columns.map((c) => (
                  <td key={c} className="whitespace-nowrap px-2.5 py-1.5 tabular-nums">
                    {cell(r[c], c)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="border-t px-2.5 py-1 text-[0.6875rem] text-muted-foreground">
        {rows.length > MAX_ROWS
          ? `Mostrando ${MAX_ROWS} de ${rows.length} filas`
          : `${rows.length} ${rows.length === 1 ? 'fila' : 'filas'}`}
      </p>
    </div>
  )
}

function SqlDetails({ sql }: { sql: string }) {
  return (
    <details className="group text-xs">
      <summary className="inline-flex cursor-pointer select-none list-none items-center gap-1.5 rounded-md text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 [&::-webkit-details-marker]:hidden">
        <Code2 className="size-3.5" aria-hidden="true" />
        <span className="group-open:hidden">Ver consulta SQL</span>
        <span className="hidden group-open:inline">Ocultar consulta SQL</span>
        <span className="rounded-full bg-muted px-1.5 py-px text-[0.625rem] text-muted-foreground">
          solo lectura
        </span>
      </summary>
      <pre className="mt-2 max-h-48 animate-fade-in overflow-auto rounded-lg border bg-muted/60 p-3 font-mono text-[0.6875rem] text-foreground leading-relaxed">
        <code>{sql}</code>
      </pre>
    </details>
  )
}

export function MessageBubble({ message }: { message: ChatMessage }) {
  const user = message.role === 'user'
  const rows = message.rows ?? []
  const columns = message.columns ?? []
  const hasTable = rows.length > 0 && columns.length > 0

  if (user) {
    return (
      <div className="max-w-[85%] rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-primary-foreground text-sm shadow-xs">
        <p className="whitespace-pre-wrap break-words">{message.content}</p>
      </div>
    )
  }

  return (
    <div className={cn('flex min-w-0 gap-2.5', hasTable ? 'w-full' : 'max-w-[92%]')}>
      {message.error ? (
        <span
          className="grid size-7 shrink-0 place-items-center rounded-full bg-destructive/10 text-destructive"
          aria-hidden="true"
        >
          <AlertCircle className="size-3.5" />
        </span>
      ) : (
        <AssistantAvatar />
      )}
      <div className="grid min-w-0 flex-1 gap-1">
        <span className="flex items-center gap-1.5 font-medium text-[0.6875rem] text-muted-foreground">
          Asistente
          {message.createdAt && (
            <span className="font-normal">· {formatTime(message.createdAt)}</span>
          )}
        </span>
        <div
          className={cn(
            'grid min-w-0 gap-2.5 rounded-2xl rounded-tl-md px-3.5 py-2.5 text-sm',
            message.error
              ? 'border border-destructive/30 bg-destructive/8'
              : 'bg-muted/70 text-foreground',
          )}
        >
          <p className="whitespace-pre-wrap break-words">{message.content}</p>
          {hasTable && <ResultTable columns={columns} rows={rows} />}
          {message.sql && <SqlDetails sql={message.sql} />}
        </div>
      </div>
    </div>
  )
}

/** Mensaje fijo (bienvenida, error del historial) con la misma forma que los demás. */
export function Bubble({
  from,
  content,
  error = false,
}: {
  from: 'user' | 'assistant'
  content: string
  error?: boolean
}) {
  return (
    <li className={cn('flex', from === 'user' ? 'justify-end' : 'justify-start')}>
      <MessageBubble message={{ id: 'static', role: from, content, error, createdAt: '' }} />
    </li>
  )
}

export function TypingIndicator() {
  return (
    <div className="flex items-end gap-2.5">
      <AssistantAvatar />
      <div
        className="flex items-center gap-1 rounded-2xl rounded-tl-md bg-muted/70 px-4 py-3"
        role="status"
        aria-label="El asistente está escribiendo"
      >
        {[0, 1, 2].map((i) => (
          <m.span
            key={i}
            className="size-1.5 rounded-full bg-muted-foreground"
            animate={{ y: [0, -4, 0], opacity: [0.5, 1, 0.5] }}
            transition={{ duration: 0.9, repeat: Number.POSITIVE_INFINITY, delay: i * 0.15 }}
          />
        ))}
      </div>
    </div>
  )
}
