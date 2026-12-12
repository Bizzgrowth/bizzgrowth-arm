import {
  COPILOT_ACTION_KIND_LABELS,
  COPILOT_PROPOSAL_STATE_LABELS,
  type Message,
} from '@inmobiliaria/contracts'
import { Link } from '@tanstack/react-router'
import { ChevronRight } from 'lucide-react'
import { EmployeeIaIcon } from '@/components/shared/employee-ia-icon'

import { formatPhone } from '@/components/shared/formatters'
import { cn } from '@/lib/utils'
import { authorTextClass } from './group-avatar'

/*
 * Partes de la burbuja de un GRUPO: el nombre de quien escribió (con su color, «Equipo» si
 * es alguien de la inmobiliaria y el celular si WhatsApp no da nombre) y, para los administradores,
 * la marca del copiloto (lo atendió o es su respuesta) con la propuesta resumida y el enlace a su
 * traza en Bandeja › Copiloto.
 */

const COPILOT_GREEN =
  'border-gold/40 bg-gold/10 text-gold-foreground hover:bg-gold/18 dark:bg-gold/14 dark:text-gold'

/** Nombre visible del autor (la línea, una persona del equipo o el participante). */
export function authorLabel(msg: Message): string {
  const a = msg.groupAuthor
  if (!a) return ''
  if (a.line) {
    if (msg.copilot?.direction === 'out') return 'Copiloto'
    return a.name ? `${a.name} · desde la Bandeja` : 'La línea'
  }
  return a.name ?? (a.phone ? formatPhone(a.phone) : 'Participante')
}

/** Línea del autor arriba del contenido (solo la primera de una seguidilla del mismo autor). */
export function GroupAuthorLine({ msg, mine }: { msg: Message; mine: boolean }) {
  const a = msg.groupAuthor
  if (!a) return null
  // Como WhatsApp: el celular solo de quien no es del equipo (y si WhatsApp dio un nombre).
  const showPhone = !a.line && !a.team && a.name && a.phone
  return (
    <p className="mb-0.5 flex min-w-0 items-baseline gap-1.5 pr-6 text-[0.75rem] leading-tight">
      <span
        className={cn(
          'min-w-0 max-w-full shrink-0 truncate font-semibold',
          mine ? 'text-primary-foreground/90' : authorTextClass(a.key),
        )}
      >
        {authorLabel(msg)}
      </span>
      {a.team && !a.line && (
        <span className="shrink-0 rounded bg-primary/10 px-1 font-medium text-[0.625rem] text-primary dark:bg-primary/20">
          Equipo
        </span>
      )}
      {showPhone && (
        <span
          className={cn(
            'min-w-0 truncate whitespace-nowrap text-[0.6875rem] tabular-nums',
            mine ? 'text-primary-foreground/70' : 'text-muted-foreground',
          )}
        >
          {formatPhone(a.phone)}
        </span>
      )}
    </p>
  )
}

/** Marca del copiloto bajo el mensaje (solo llega a los administradores). */
export function CopilotMark({ msg, mine }: { msg: Message; mine: boolean }) {
  const c = msg.copilot
  if (!c || (c.direction === 'in' && c.status !== 'handled' && c.status !== 'error')) return null
  const text =
    c.direction === 'out'
      ? c.proposal
        ? `Propuesta: ${labelOf(c.proposal.kind)} · ${stateOf(c.proposal.status)}`
        : 'Respuesta del copiloto'
      : c.status === 'error'
        ? 'El copiloto no pudo atenderlo'
        : 'Lo atendió el copiloto'
  return (
    <Link
      to="/bandeja"
      search={{ v: 'copilot', cp: c.chat }}
      className={cn(
        'mt-1 inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 font-medium text-[0.6875rem] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50',
        COPILOT_GREEN,
        mine ? 'justify-self-end' : 'justify-self-start',
      )}
      title="Ver la conversación y la traza del copiloto"
    >
      <EmployeeIaIcon className="size-3 shrink-0" aria-hidden="true" />
      <span className="truncate">{text}</span>
      <ChevronRight className="size-3 shrink-0 opacity-70" aria-hidden="true" />
    </Link>
  )
}

const labelOf = (kind: string) =>
  (COPILOT_ACTION_KIND_LABELS as Record<string, string>)[kind] ?? 'Cambio'
const stateOf = (s: string) => (COPILOT_PROPOSAL_STATE_LABELS as Record<string, string>)[s] ?? s
