import type { CopilotHistoryEntry, CopilotVoiceRejectReason } from '@inmobiliaria/contracts'
import { ChevronRight, PhoneCall, PhoneOff, ShieldCheck } from 'lucide-react'
import { cn } from '@/lib/utils'
import { timeFmt } from './format'

/*
 * Tarjeta de una LLAMADA de WhatsApp al copiloto en el hilo de la persona (Bandeja ›
 * Copiloto, solo lectura): cuándo, cuánto duró, si dijo bien el PIN, cuántos pedidos hizo, si le
 * llegó el resumen por WhatsApp y la transcripción plegada (el PIN aparece tachado). Los pedidos y
 * respuestas de la llamada van como mensajes normales con la marca «en llamada» y su traza.
 */

type CallEntry = Extract<CopilotHistoryEntry, { type: 'call' }>

const REASONS: Record<CopilotVoiceRejectReason, string> = {
  unknown_caller: 'número que no es del equipo',
  excluded: 'persona apagada en el copiloto',
  not_recognized: 'WhatsApp sin conectar',
  calls_off: 'llamadas apagadas',
  copilot_off: 'copiloto apagado',
  no_pin: 'sin PIN',
  pin_failed: 'PIN incorrecto 3 veces (bloqueado 15 min)',
  pin_locked: 'PIN bloqueado',
  minutes_cap: 'tope de minutos del mes',
  call_too_long: 'tiempo máximo de la llamada',
}

/** Líneas de la transcripción con una clave estable (el orden no cambia: es un registro). */
const lines = (t: NonNullable<CallEntry['call']['transcript']>) =>
  t.map((line, n) => ({ ...line, key: `${n}:${line.role}` }))

const duration = (s: number | null) => {
  if (s === null) return 'en curso'
  const m = Math.floor(s / 60)
  const r = s % 60
  return m ? `${m} min${r ? ` ${r} s` : ''}` : `${r} s`
}

export function CopilotCallCard({ c }: { c: CallEntry }) {
  const call = c.call
  const rejected = call.status === 'rejected'
  const facts = [
    duration(call.durationSecs),
    call.pinVerified ? 'PIN verificado' : null,
    call.requests ? `${call.requests} ${call.requests === 1 ? 'pedido' : 'pedidos'}` : null,
    call.summarySent ? 'resumen enviado por WhatsApp' : null,
  ].filter(Boolean)
  const Icon = rejected ? PhoneOff : PhoneCall
  return (
    <div className="flex justify-center px-2" data-copilot-call={c.id}>
      <div
        className={cn(
          'grid w-full max-w-xl gap-2 rounded-2xl border px-3 py-2.5 text-sm shadow-xs',
          rejected ? 'border-destructive/25 bg-destructive/5' : 'border-primary/20 bg-card',
        )}
      >
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span
            className={cn(
              'grid size-7 shrink-0 place-items-center rounded-full',
              rejected ? 'bg-destructive/10 text-destructive' : 'bg-primary/10 text-primary',
            )}
          >
            <Icon className="size-3.5" aria-hidden="true" />
          </span>
          <span className="font-medium">
            {rejected ? 'Llamada no atendida' : 'Llamada de WhatsApp'}
            {c.author ? ` · ${c.author.name}` : ''}
          </span>
          <time dateTime={c.at} className="ml-auto text-muted-foreground text-xs tabular-nums">
            {timeFmt.format(new Date(c.at))}
          </time>
        </div>
        <p className="flex flex-wrap items-center gap-x-1.5 text-muted-foreground text-xs">
          {rejected && call.reason ? (
            <span className="text-destructive">Motivo: {REASONS[call.reason]}</span>
          ) : null}
          {facts.map((f, i) => (
            <span key={f} className="inline-flex items-center gap-1.5">
              {(i > 0 || (rejected && call.reason)) && <span aria-hidden="true">·</span>}
              {f === 'PIN verificado' && (
                <ShieldCheck className="size-3 text-success" aria-hidden="true" />
              )}
              {f}
            </span>
          ))}
        </p>
        {call.transcript?.length ? (
          <details className="group rounded-lg bg-muted/40">
            <summary className="flex cursor-pointer list-none items-center gap-1 px-2 py-1.5 font-medium text-xs [&::-webkit-details-marker]:hidden">
              <ChevronRight
                className="size-3.5 transition-transform group-open:rotate-90 motion-reduce:transition-none"
                aria-hidden="true"
              />
              Transcripción ({call.transcript.length})
            </summary>
            <ol className="grid gap-1 px-2 pb-2 text-xs">
              {lines(call.transcript).map((t) => (
                <li key={t.key} className="text-pretty">
                  <span
                    className={cn(
                      'font-medium',
                      t.role === 'copilot' ? 'text-primary' : 'text-foreground',
                    )}
                  >
                    {t.role === 'copilot' ? 'Copiloto' : (c.author?.name ?? 'Persona')}:
                  </span>{' '}
                  <span className="text-muted-foreground">{t.text}</span>
                </li>
              ))}
            </ol>
          </details>
        ) : null}
      </div>
    </div>
  )
}
