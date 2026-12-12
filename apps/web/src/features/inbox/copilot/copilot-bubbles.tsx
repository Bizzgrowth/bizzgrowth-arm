import type { CopilotHistoryEntry } from '@inmobiliaria/contracts'
import { Link } from '@tanstack/react-router'
import { Building2, ChevronRight, FileText, ImageOff, PhoneCall, ShieldOff } from 'lucide-react'
import type { ReactNode } from 'react'
import { TurnTrace } from '@/components/shared/assistant-activity/turn-trace'
import { EmployeeIaIcon } from '@/components/shared/employee-ia-icon'

import { cn } from '@/lib/utils'
import { ImageBody } from '../messages/bubble-media'
import { VideoCard } from '../messages/video-card'
import { VoiceMessage } from '../messages/voice-message'
import { PersonAvatar } from './copilot-person'
import { asInboxMessage } from './copilot-viewer'
import { timeFmt } from './format'

/*
 * Burbujas del hilo del copiloto con la lectura de un chat de clientes de la Bandeja: los
 * pedidos de cada persona a la izquierda (su foto o iniciales y su nombre al empezar cada tanda,
 * como un grupo de WhatsApp), las respuestas del copiloto a la derecha en el color del equipo; fotos
 * con el visor, notas de voz con el reproductor y la transcripción, y bajo cada pedido la TRAZA DE
 * LA IA plegada (la misma de los clientes, regla E5). Sin menú de acciones: solo lectura (A7).
 */

type Msg = Extract<CopilotHistoryEntry, { type: 'message' }>
type TraceEntry = Extract<CopilotHistoryEntry, { type: 'trace' }>

const bubble = (out: boolean) =>
  cn(
    'relative grid min-w-0 max-w-full grid-cols-[minmax(0,1fr)] gap-1 text-sm shadow-xs',
    out
      ? 'rounded-2xl rounded-br-md bg-primary px-2.5 py-1.5 text-primary-foreground'
      : 'rounded-2xl rounded-bl-md border bg-card px-2.5 py-1.5 text-card-foreground',
  )

function PropertyLink({ id, title, out }: { id: string; title: string; out: boolean }) {
  return (
    <Link
      to="/properties/$id"
      params={{ id }}
      className={cn(
        'inline-flex w-fit max-w-full items-center gap-1 rounded-md px-1.5 py-0.5 font-medium text-xs transition-colors',
        out
          ? 'bg-primary-foreground/14 text-primary-foreground hover:bg-primary-foreground/22'
          : 'bg-primary/8 text-primary hover:bg-primary/14',
      )}
    >
      <Building2 className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 truncate">{title}</span>
      <ChevronRight className="size-3 shrink-0" aria-hidden="true" />
    </Link>
  )
}

/** Foto que solo existe como referencia de WhatsApp (o que ya no está en el apartamento). */
function MissingMedia({ m }: { m: Msg }) {
  const doc = m.kind === 'document'
  const Icon = doc ? FileText : ImageOff
  const title =
    m.photo === 'removed'
      ? doc
        ? 'Documento que ya no está en el apartamento'
        : 'Foto que ya no está en el apartamento'
      : doc
        ? 'Documento recibido · no se guardó'
        : 'Foto recibida · no se guardó'
  return (
    <div className="flex w-[min(18rem,64vw)] items-center gap-2.5 rounded-xl bg-muted/70 px-3 py-2.5 text-muted-foreground">
      <Icon className="size-5 shrink-0" aria-hidden="true" />
      <span className="grid min-w-0 gap-0.5">
        <span className="font-medium text-foreground/80 text-xs">{title}</span>
        <span className="text-[0.6875rem] leading-snug">
          {m.photo === 'removed'
            ? 'La quitaron después de guardarla.'
            : 'Solo se guarda si se usa en un cambio confirmado; si no, se descarta.'}
        </span>
      </span>
    </div>
  )
}

function Body({ m }: { m: Msg }) {
  const out = m.direction === 'out'
  const text = m.text ? <p className="whitespace-pre-wrap break-words px-0.5">{m.text}</p> : null
  if (m.kind === 'voice' && m.media) return <VoiceMessage media={m.media} mine={out} />
  if (m.kind === 'video' && m.media) {
    // El video para estados que armó el copiloto.
    return (
      <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
        <VideoCard msg={asInboxMessage(m)} media={m.media} />
        {m.media.caption && (
          <p className="whitespace-pre-wrap break-words px-0.5">{m.media.caption}</p>
        )}
        {text}
      </div>
    )
  }
  if (m.kind === 'image' || m.kind === 'document') {
    return (
      <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
        {m.media ? <ImageBody msg={asInboxMessage(m)} media={m.media} /> : <MissingMedia m={m} />}
        {m.media?.caption && (
          <p className="whitespace-pre-wrap break-words px-0.5">{m.media.caption}</p>
        )}
        {m.property && <PropertyLink id={m.property.id} title={m.property.title} out={out} />}
        {text}
      </div>
    )
  }
  return text ?? <p className="px-0.5 italic opacity-80">(sin texto)</p>
}

/** Intento de alguien NO autorizado: solo que ocurrió (nunca hubo texto). */
function IgnoredRow({ m }: { m: Msg }) {
  return (
    <p className="mx-auto inline-flex max-w-full items-center gap-1.5 rounded-full bg-muted px-3 py-1 text-[0.75rem] text-muted-foreground">
      <ShieldOff className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="truncate">
        Intento ignorado{m.who ? ` · ${m.who}` : ''} (no autorizado) ·{' '}
        {timeFmt.format(new Date(m.at))}
      </span>
    </p>
  )
}

/** Textos de la traza del copiloto (la misma pieza que la del Empleado IA con los clientes). */
const TRACE_LABELS = {
  noReply: 'Descartado por el filtro',
  note: 'Solo la ven los administradores: no se envió por WhatsApp.',
  empty: 'Sin pasos registrados.',
}

/** Columna de un pedido: avatar (o su hueco, para alinear la tanda) + burbuja + traza. */
function InRow({
  first,
  avatar,
  children,
}: {
  first: boolean
  avatar: ReactNode
  children: ReactNode
}) {
  return (
    <div className={cn('flex items-start gap-2', !first && '-mt-1')}>
      <span className="flex w-8 shrink-0 justify-center pt-0.5">{first ? avatar : null}</span>
      <div className="flex min-w-0 max-w-[82%] flex-col items-start sm:max-w-[70%]">{children}</div>
    </div>
  )
}

/** El pedido o la respuesta se dijo en una llamada de WhatsApp. */
function CallMark({ out = false }: { out?: boolean }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-1.5 py-px font-medium text-[0.625rem]',
        out ? 'bg-primary-foreground/15 text-primary-foreground' : 'bg-primary/10 text-primary',
      )}
    >
      <PhoneCall className="size-2.5" aria-hidden="true" />
      en llamada
    </span>
  )
}

export function CopilotMessageRow({ m, first }: { m: Msg; first: boolean }) {
  if (m.ignored) return <IgnoredRow m={m} />
  const out = m.direction === 'out'
  const time = (
    <time
      dateTime={m.at}
      className={cn(
        'justify-self-end text-[0.6875rem] tabular-nums',
        out ? 'text-primary-foreground/80' : 'text-muted-foreground',
      )}
    >
      {timeFmt.format(new Date(m.at))}
    </time>
  )
  if (out) {
    return (
      <div className="flex justify-end" data-copilot-message={m.id}>
        <div className={cn(bubble(true), 'max-w-[82%] sm:max-w-[70%]')}>
          <span className="inline-flex items-center gap-1 font-medium text-[0.6875rem] text-primary-foreground/85">
            <EmployeeIaIcon className="size-3.5" aria-hidden="true" /> Copiloto
            {m.viaCall && <CallMark out />}
          </span>
          <Body m={m} />
          {time}
        </div>
      </div>
    )
  }
  const name = m.author?.name ?? m.who ?? 'Persona del equipo'
  return (
    <div data-copilot-message={m.id}>
      <InRow
        first={first}
        avatar={
          <PersonAvatar
            size="sm"
            person={m.author ?? { name, phone: null, user: null, status: 'removed' }}
          />
        }
      >
        <div className={bubble(false)}>
          {(first || m.viaCall) && (
            <span className="flex flex-wrap items-center gap-1.5">
              {first && <span className="font-semibold text-[0.75rem] text-primary">{name}</span>}
              {m.viaCall && <CallMark />}
            </span>
          )}
          <Body m={m} />
          {time}
        </div>
        {m.trace && (
          <TurnTrace
            trace={m.trace}
            align="start"
            labels={TRACE_LABELS}
            className="mt-0.5 max-w-full sm:max-w-full"
          />
        )}
      </InRow>
    </div>
  )
}

/** Pedido que el filtro descartó antes del turno (sin mensaje guardado): solo su traza. */
export function CopilotTraceRow({ e }: { e: TraceEntry }) {
  const name = e.author?.name ?? 'Persona del equipo'
  return (
    <InRow
      first
      avatar={
        <PersonAvatar
          size="sm"
          person={e.author ?? { name, phone: null, user: null, status: 'removed' }}
        />
      }
    >
      <span className="px-1 text-[0.75rem] text-muted-foreground">
        <span className="font-medium text-foreground/80">{name}</span> · pedido descartado ·{' '}
        {timeFmt.format(new Date(e.at))}
      </span>
      <TurnTrace
        trace={e.trace}
        align="start"
        labels={TRACE_LABELS}
        className="max-w-full sm:max-w-full"
      />
    </InRow>
  )
}
