import {
  COPILOT_ACTION_KIND_LABELS,
  COPILOT_PROPOSAL_STATE_LABELS,
  type CopilotHistoryEntry,
  type CopilotProposalOp,
  type CopilotProposalPhoto,
  type CopilotProposalState,
} from '@inmobiliaria/contracts'
import { Link } from '@tanstack/react-router'
import { ArrowRight, Building2, ChevronRight, ImageOff, Minus, Plus, Star } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useThreadActions, type ViewerItem } from '../messages/context'
import { PersonAvatar } from './copilot-person'
import { timeFmt } from './format'

/*
 * PROPUESTA del copiloto como tarjeta rica (la que esperó el SÍ): por cada operación, el
 * cambio «antes → después», el apartamento enlazado a su ficha y las fotos con miniatura (agregar,
 * quitar o portada; las que aún no se guardan o nunca se guardaron, con su marca); el resultado y
 * quién la confirmó y cuándo (solo quien la pidió puede confirmarla).
 */

type Proposal = Extract<CopilotHistoryEntry, { type: 'proposal' }>

const STATE_TONE: Record<CopilotProposalState, string> = {
  pending: 'bg-warning/18 text-warning-foreground dark:text-warning',
  applied: 'bg-success/12 text-success',
  cancelled: 'bg-muted text-muted-foreground',
  expired: 'bg-muted text-muted-foreground',
  failed: 'bg-destructive/10 text-destructive',
  superseded: 'bg-muted text-muted-foreground',
}

const ROLE = {
  add: { icon: Plus, label: 'Agregar', tone: 'bg-success text-white' },
  remove: { icon: Minus, label: 'Quitar', tone: 'bg-destructive text-white' },
  cover: { icon: Star, label: 'Portada', tone: 'bg-gold text-gold-foreground' },
} as const

const PHOTO_NOTE: Record<CopilotProposalPhoto['state'], string> = {
  saved: '',
  pending: 'Se guarda al confirmar',
  discarded: 'No se guardó',
  removed: 'Ya no está',
}

function Photos({ photos }: { photos: CopilotProposalPhoto[] }) {
  const actions = useThreadActions()
  const viewer: ViewerItem[] = photos.flatMap((p) =>
    p.url ? [{ kind: 'image' as const, src: p.url, thumb: p.thumbUrl }] : [],
  )
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Fotos de la propuesta">
      {photos.map((p) => {
        const role = ROLE[p.role]
        const label = `${role.label} foto ${p.n}${PHOTO_NOTE[p.state] ? ` · ${PHOTO_NOTE[p.state]}` : ''}`
        const src = p.thumbUrl ?? p.url
        return (
          <li key={`${p.role}-${p.n}`}>
            <button
              type="button"
              disabled={!p.url}
              title={label}
              aria-label={label}
              onClick={() =>
                p.url &&
                actions?.openViewer(
                  viewer,
                  Math.max(
                    0,
                    viewer.findIndex((v) => v.src === p.url),
                  ),
                )
              }
              className="group relative block size-16 overflow-hidden rounded-lg bg-muted outline-none ring-1 ring-border focus-visible:ring-2 focus-visible:ring-ring/60 disabled:cursor-default"
            >
              {src && p.state !== 'removed' ? (
                <img
                  src={src}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  className="size-full object-cover transition duration-300 group-hover:scale-105 group-disabled:group-hover:scale-100"
                />
              ) : (
                <span className="grid size-full place-items-center px-1 text-center text-[0.625rem] text-muted-foreground leading-tight">
                  <ImageOff className="mx-auto size-4" aria-hidden="true" />
                  {PHOTO_NOTE[p.state] || 'Sin vista'}
                </span>
              )}
              <span
                aria-hidden="true"
                className={cn(
                  'absolute top-1 left-1 flex size-4 items-center justify-center rounded-full shadow-xs',
                  role.tone,
                )}
              >
                <role.icon className="size-3" />
              </span>
              <span className="absolute right-1 bottom-1 rounded bg-black/55 px-1 font-medium text-[0.625rem] text-white tabular-nums">
                {p.n}
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

function Op({ op }: { op: CopilotProposalOp }) {
  return (
    <section className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 rounded-xl bg-muted/45 px-3 py-2.5">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="min-w-0 font-medium text-[0.8125rem] leading-snug">{op.title}</span>
        {op.property && (
          <Link
            to="/properties/$id"
            params={{ id: op.property.id }}
            className="inline-flex max-w-full items-center gap-1 rounded-md bg-primary/8 px-1.5 py-0.5 font-medium text-primary text-xs transition-colors hover:bg-primary/14"
          >
            <Building2 className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">Ver ficha</span>
            <ChevronRight className="size-3 shrink-0" aria-hidden="true" />
          </Link>
        )}
      </div>
      {op.changes.length > 0 && (
        <dl className="grid gap-1.5 text-[0.8125rem]">
          {op.changes.map((c) => (
            <div
              key={`${c.label}-${c.after}`}
              className="grid gap-0.5 sm:grid-cols-[minmax(7rem,auto)_1fr] sm:gap-3"
            >
              <dt className="text-muted-foreground">{c.label}</dt>
              <dd className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
                <span className="break-words text-muted-foreground line-through decoration-muted-foreground/50">
                  {c.before}
                </span>
                <ArrowRight
                  className="size-3.5 shrink-0 text-muted-foreground"
                  aria-label="pasa a"
                />
                <span className="break-words font-semibold">{c.after}</span>
              </dd>
            </div>
          ))}
        </dl>
      )}
      {op.lines.length > 0 && (
        <div className="grid gap-0.5 whitespace-pre-wrap break-words text-[0.8125rem] leading-snug">
          {op.lines.map((l, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: líneas fijas de un resumen inmutable
            <p key={i}>{l}</p>
          ))}
        </div>
      )}
      {op.photos.length > 0 && <Photos photos={op.photos} />}
    </section>
  )
}

function Outcome({ p }: { p: Proposal }) {
  const at = (iso: string | null) => (iso ? timeFmt.format(new Date(iso)) : '')
  const text =
    p.state === 'applied' || p.state === 'failed'
      ? `Confirmada por ${p.confirmedBy ?? 'la persona'}${p.confirmedAt ? ` · ${at(p.confirmedAt)}` : ''}`
      : p.state === 'pending'
        ? `Espera el SÍ hasta las ${at(p.expiresAt)}`
        : p.state === 'expired'
          ? `Venció sin respuesta · ${at(p.expiresAt)}`
          : p.state === 'superseded'
            ? `Reemplazada por una corrección${p.resolvedAt ? ` · ${at(p.resolvedAt)}` : ''}`
            : `Cancelada${p.resolvedAt ? ` · ${at(p.resolvedAt)}` : ''}`
  return <span>{text}</span>
}

export function CopilotProposalCard({ p }: { p: Proposal }) {
  const kind = COPILOT_ACTION_KIND_LABELS[p.kind]
  const state = COPILOT_PROPOSAL_STATE_LABELS[p.state]
  return (
    <article
      aria-label={`Propuesta: ${kind} (${state})`}
      className="mx-auto grid w-full min-w-0 max-w-lg grid-cols-[minmax(0,1fr)] gap-2.5 rounded-2xl border bg-card px-3.5 py-3 shadow-xs"
    >
      <header className="flex min-w-0 items-center gap-2">
        {p.author && <PersonAvatar person={p.author} size="xs" />}
        <span className="grid min-w-0 flex-1">
          <span className="font-medium text-[0.6875rem] text-muted-foreground uppercase tracking-wide">
            Propuesta{p.who ? ` · ${p.who}` : ''}
          </span>
          <span className="truncate font-semibold text-sm">{kind}</span>
        </span>
        <span
          className={cn(
            'shrink-0 rounded-md px-1.5 py-0.5 font-medium text-[0.6875rem]',
            STATE_TONE[p.state],
          )}
        >
          {state}
        </span>
      </header>
      {p.ops.length > 0
        ? p.ops.map((op, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: operaciones fijas de una propuesta inmutable
            <Op key={i} op={op} />
          ))
        : p.summary && (
            <p className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-muted/50 px-2.5 py-2 text-[0.8125rem] leading-snug">
              {p.summary}
            </p>
          )}
      {p.result && (
        <p
          className={cn(
            'whitespace-pre-wrap break-words rounded-lg px-2.5 py-1.5 text-[0.8125rem]',
            p.state === 'failed' ? 'bg-destructive/8' : 'bg-success/8',
          )}
        >
          <span className="font-medium">Resultado: </span>
          {p.result}
        </p>
      )}
      <footer className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[0.6875rem] text-muted-foreground">
        <Outcome p={p} />
        <time dateTime={p.at} className="tabular-nums">
          Propuesta {timeFmt.format(new Date(p.at))}
        </time>
      </footer>
    </article>
  )
}
