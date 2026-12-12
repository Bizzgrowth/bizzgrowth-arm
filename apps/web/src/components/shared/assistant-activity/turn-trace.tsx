import type { AssistantTrace } from '@inmobiliaria/contracts'
import { CheckCircle2, ChevronRight, CircleSlash, Sparkles, XCircle } from 'lucide-react'
import { useId, useState, useSyncExternalStore } from 'react'
import { cn } from '@/lib/utils'
import { formatThinkingTime, stepDoneLabel } from './steps'

/*
 * Lo que pensó e hizo el Empleado IA en un turno, PLEGADO junto a su mensaje (como en los
 * chats de IA): cerrado por defecto, «Pensó 6 s · 3 pasos ›»; abierto, la lista de pasos (qué
 * herramienta, qué buscó o decidió y cuánto tardó) y el razonamiento recortado con «Ver más».
 * Si no respondió, «Decidió no responder ›» con el porqué. Es interno: nunca llega al cliente.
 * Mismo componente en la Bandeja y en el chat de prueba del módulo. Si el turno salió al
 * devolverle el control al Empleado IA, lo dice («Al retomar el chat · pensó 6 s»).
 */

/** Lo que se ve del razonamiento antes de «Ver más». */
const PREVIEW_CHARS = 600

/** El turno salió al devolverle el control (no porque el cliente escribiera). */
const RESUME_PREFIX = 'Al retomar el chat · '
const RESUME_NOTE =
  'Turno al devolverle el control: atendió lo que el cliente había escrito mientras lo atendía una persona.'

function headline(trace: AssistantTrace, noReply = 'Decidió no responder'): string {
  const prefix = trace.trigger === 'resume' ? RESUME_PREFIX : ''
  if (trace.outcome === 'no_reply') return `${prefix}${noReply}`
  const n = trace.steps.length
  const steps = n ? ` · ${n} ${n === 1 ? 'paso' : 'pasos'}` : ''
  const thought = `Pensó ${formatThinkingTime(trace.durationMs)}${steps}`
  return prefix ? `${prefix}${thought.charAt(0).toLowerCase()}${thought.slice(1)}` : thought
}

function Reasoning({ text }: { text: string }) {
  const [all, setAll] = useState(false)
  const long = text.length > PREVIEW_CHARS
  const shown = all || !long ? text : `${text.slice(0, PREVIEW_CHARS).trimEnd()}…`
  return (
    <div className="grid gap-1">
      <span className="font-medium text-[0.6875rem] text-muted-foreground uppercase tracking-wide">
        Razonamiento
      </span>
      <p className="whitespace-pre-wrap break-words text-foreground/80 leading-relaxed">{shown}</p>
      {long && (
        <button
          type="button"
          className="w-fit rounded font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring"
          onClick={() => setAll((v) => !v)}
        >
          {all ? 'Ver menos' : 'Ver más'}
        </button>
      )}
    </div>
  )
}

/*
 * Trazas abiertas, recordadas por id FUERA de la fila: el hilo es virtualizado y, al llegar un
 * mensaje o volver a medir, destruye y crea las filas; con estado local el plegable se cerraba
 * solo justo después de abrirlo. Dura lo que la pestaña (no se guarda).
 */
const openTraces = new Set<string>()
const listeners = new Set<() => void>()
const subscribe = (fn: () => void) => {
  listeners.add(fn)
  return () => void listeners.delete(fn)
}
/** Cierra todas (las pruebas lo llaman entre casos: el estado vive fuera de los componentes). */
export function closeAllTraces() {
  openTraces.clear()
  for (const fn of listeners) fn()
}
function toggleTrace(id: string) {
  if (openTraces.has(id)) openTraces.delete(id)
  else openTraces.add(id)
  for (const fn of listeners) fn()
}

export function TurnTrace({
  trace,
  align = 'end',
  className,
  labels,
}: {
  trace: AssistantTrace
  /** Del lado de la burbuja a la que acompaña. */
  align?: 'start' | 'end'
  className?: string
  /** Textos propios (el copiloto del equipo no habla con clientes). */
  labels?: { noReply?: string; note?: string; empty?: string }
}) {
  const open = useSyncExternalStore(
    subscribe,
    () => openTraces.has(trace.id),
    () => false,
  )
  const panelId = useId()
  const noReply = trace.outcome === 'no_reply'
  return (
    <div
      className={cn(
        'grid w-full max-w-[82%] gap-1 text-xs sm:max-w-[70%]',
        align === 'end' ? 'justify-items-end' : 'justify-items-start',
        className,
      )}
    >
      <button
        type="button"
        aria-expanded={open}
        data-trace-id={trace.id}
        aria-controls={panelId}
        onClick={() => toggleTrace(trace.id)}
        className={cn(
          'inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-muted-foreground transition-colors',
          'hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring',
          noReply && 'text-warning-foreground dark:text-warning',
        )}
      >
        {noReply ? (
          <CircleSlash className="size-3.5 shrink-0" aria-hidden="true" />
        ) : (
          <Sparkles className="size-3.5 shrink-0" aria-hidden="true" />
        )}
        <span className="truncate">{headline(trace, labels?.noReply)}</span>
        <ChevronRight
          className={cn('size-3.5 shrink-0 transition-transform', open && 'rotate-90')}
          aria-hidden="true"
        />
      </button>
      {open && (
        <div
          id={panelId}
          className="grid w-full gap-2.5 rounded-xl border bg-card p-3 text-left text-card-foreground shadow-xs"
        >
          {trace.trigger === 'resume' && (
            <p className="text-muted-foreground leading-snug">{RESUME_NOTE}</p>
          )}
          {trace.reason && <p className="font-medium leading-snug">{trace.reason}</p>}
          {trace.steps.length > 0 && (
            <ol className="grid gap-1.5" aria-label="Pasos del Empleado IA">
              {trace.steps.map((s, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: lista fija de la traza
                <li key={i} className="flex items-start gap-2">
                  {s.ok ? (
                    <CheckCircle2
                      className="mt-px size-3.5 shrink-0 text-success"
                      aria-label="Bien"
                    />
                  ) : (
                    <XCircle
                      className="mt-px size-3.5 shrink-0 text-destructive"
                      aria-label="Falló"
                    />
                  )}
                  <span className="grid min-w-0 flex-1">
                    <span className="font-medium">{stepDoneLabel(s.step, s.tool)}</span>
                    {s.summary && (
                      <span className="break-words text-muted-foreground">{s.summary}</span>
                    )}
                  </span>
                  {s.ms > 0 && (
                    <span className="shrink-0 text-muted-foreground tabular-nums">
                      {formatThinkingTime(s.ms)}
                    </span>
                  )}
                </li>
              ))}
            </ol>
          )}
          {trace.reasoning && <Reasoning text={trace.reasoning} />}
          {!trace.reason && !trace.steps.length && !trace.reasoning && (
            <p className="text-muted-foreground">
              {labels?.empty ?? 'Respondió sin usar herramientas.'}
            </p>
          )}
          <p className="text-[0.6875rem] text-muted-foreground">
            {labels?.note ?? 'Solo lo ve el equipo: no se envió al cliente.'}
          </p>
        </div>
      )}
    </div>
  )
}
