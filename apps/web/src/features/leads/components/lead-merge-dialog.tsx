import type { LeadChannel, LeadDetail, LeadMergeSide } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import {
  ArrowLeftRight,
  Brain,
  CalendarClock,
  Eye,
  MessagesSquare,
  Search,
  Siren,
  TriangleAlert,
} from 'lucide-react'
import { AnimatePresence, m, useReducedMotion } from 'motion/react'
import { useEffect, useId, useState } from 'react'
import { useDebouncedValue } from '@/components/shared/use-debounced-value'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { CHANNEL_LABEL, CHANNEL_TONE, ChannelIcon } from '@/features/channels/channel-icon'
import { formatRelative } from '@/features/properties/format'
import { cn } from '@/lib/utils'
import { leadContactLine, leadDisplayName, STATUS_DOT, STATUS_LABEL } from '../labels'
import { mergeCandidatesQuery, mergePreviewQuery, useMergeLeads } from '../merge'

/*
 * Unir con otro cliente: la misma persona escribió por WhatsApp y por Instagram (o
 * Messenger) y quedó como dos leads. Paso 1: buscar al otro. Paso 2: vista previa (qué se mueve,
 * avisos) + confirmación explícita. Nunca automático; queda en la auditoría.
 */

function initialQuery(lead: LeadDetail): string {
  if (lead.phone) return lead.phone.replace(/^\+57/, '')
  return lead.name?.trim() ?? ''
}

export function LeadMergeDialog({
  lead,
  open,
  onOpenChange,
}: {
  lead: LeadDetail
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [query, setQuery] = useState(() => initialQuery(lead))
  const [otherId, setOtherId] = useState<string | null>(null)
  const [keepOther, setKeepOther] = useState(false)
  const [understood, setUnderstood] = useState(false)
  const navigate = useNavigate()
  const merge = useMergeLeads()

  useEffect(() => {
    if (!open) return
    setQuery(initialQuery(lead))
    setOtherId(null)
    setKeepOther(false)
    setUnderstood(false)
  }, [open, lead])

  const targetId = keepOther && otherId ? otherId : lead.id
  const sourceId = keepOther ? lead.id : otherId

  const submit = () => {
    if (!sourceId || !understood) return
    merge.mutate(
      { targetId, sourceLeadId: sourceId, confirm: true },
      {
        onSuccess: (r) => {
          onOpenChange(false)
          if (r.leadId !== lead.id) {
            void navigate({ to: '/leads/$id', params: { id: r.leadId } })
          }
        },
      },
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl gap-5" data-testid="lead-merge-dialog">
        <DialogHeader>
          <DialogTitle>Unir con otro cliente</DialogTitle>
          <DialogDescription>
            Si la misma persona escribió por WhatsApp y por Instagram o Messenger, únelos: el equipo
            y el Empleado IA verán una sola historia, con su memoria, citas y escalaciones.
          </DialogDescription>
        </DialogHeader>

        {otherId && sourceId ? (
          <MergePreview
            targetId={targetId}
            sourceId={sourceId}
            onSwap={() => setKeepOther((v) => !v)}
            understood={understood}
            onUnderstood={setUnderstood}
          />
        ) : (
          <CandidatePicker
            leadId={lead.id}
            query={query}
            onQuery={setQuery}
            onPick={(id) => {
              setOtherId(id)
              setUnderstood(false)
            }}
          />
        )}

        <DialogFooter>
          {otherId ? (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() => setOtherId(null)}
                disabled={merge.isPending}
              >
                Elegir otro
              </Button>
              <Button
                type="button"
                onClick={submit}
                disabled={!understood}
                loading={merge.isPending}
              >
                Unir clientes
              </Button>
            </>
          ) : (
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function CandidatePicker({
  leadId,
  query,
  onQuery,
  onPick,
}: {
  leadId: string
  query: string
  onQuery: (q: string) => void
  onPick: (id: string) => void
}) {
  const deferred = useDebouncedValue(query.trim())
  const candidates = useQuery(mergeCandidatesQuery(leadId, deferred))
  const inputId = useId()
  const items = candidates.data ?? []
  return (
    <div className="grid gap-3">
      <div className="grid gap-1.5">
        <Label htmlFor={inputId}>¿Con qué cliente lo unes?</Label>
        <Input
          id={inputId}
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          placeholder="Nombre, teléfono o @usuario"
          leading={<Search className="size-4" aria-hidden="true" />}
          autoComplete="off"
        />
      </div>
      <ul className="grid max-h-[min(22rem,50dvh)] gap-1.5 overflow-y-auto" aria-label="Clientes">
        {candidates.isPending ? (
          [0, 1, 2].map((i) => (
            <li key={i}>
              <Skeleton className="h-15 rounded-xl" />
            </li>
          ))
        ) : items.length === 0 ? (
          <li className="rounded-xl border border-dashed p-6 text-center text-muted-foreground text-sm">
            No hay otros clientes con “{deferred || '…'}”. Prueba con el nombre, el teléfono o el
            @usuario de Instagram.
          </li>
        ) : (
          items.map((l) => (
            <li key={l.id}>
              <button
                type="button"
                onClick={() => onPick(l.id)}
                className="group flex w-full items-center gap-3 rounded-xl border bg-card p-3 text-left transition-[background-color,border-color,transform] hover:border-primary/40 hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40 active:scale-[0.99]"
              >
                <ChannelBubble channel={l.channel} />
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="truncate font-medium">{leadDisplayName(l)}</span>
                  <span className="truncate text-muted-foreground text-xs tabular-nums">
                    {CHANNEL_LABEL[l.channel]}
                    {leadContactLine(l) ? ` · ${leadContactLine(l)}` : ''}
                  </span>
                </span>
                <span className="hidden shrink-0 items-center gap-1.5 text-muted-foreground text-xs sm:inline-flex">
                  <span className={cn('size-2 rounded-full', STATUS_DOT[l.status])} />
                  {STATUS_LABEL[l.status]}
                </span>
              </button>
            </li>
          ))
        )}
      </ul>
    </div>
  )
}

function ChannelBubble({ channel }: { channel: LeadChannel }) {
  return (
    <span
      className={cn('grid size-9 shrink-0 place-items-center rounded-full', CHANNEL_TONE[channel])}
    >
      <ChannelIcon channel={channel} className="size-4.5" />
    </span>
  )
}

function SideCard({ side, kind }: { side: LeadMergeSide; kind: 'keep' | 'merge' }) {
  const keep = kind === 'keep'
  return (
    <div
      className={cn(
        'grid min-w-0 content-start gap-3 rounded-2xl border p-4',
        keep ? 'border-primary/40 bg-primary/5' : 'border-dashed bg-muted/30',
      )}
      data-role={kind}
    >
      <span
        className={cn(
          'w-fit rounded-full px-2 py-0.5 font-medium text-[0.7rem] uppercase tracking-wide',
          keep ? 'bg-primary/12 text-primary' : 'bg-muted text-muted-foreground',
        )}
      >
        {keep ? 'Se conserva' : 'Se une y desaparece'}
      </span>
      <div className="flex min-w-0 items-center gap-3">
        <ChannelBubble channel={side.channel} />
        <div className="grid min-w-0 gap-0.5">
          <p className="truncate font-display font-semibold">{leadDisplayName(side)}</p>
          <p className="truncate text-muted-foreground text-xs tabular-nums">
            {CHANNEL_LABEL[side.channel]}
            {leadContactLine(side) ? ` · ${leadContactLine(side)}` : ''}
          </p>
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-2 text-xs">
        <div className="grid gap-0.5">
          <dt className="text-muted-foreground">Estado</dt>
          <dd className="inline-flex items-center gap-1.5">
            <span className={cn('size-2 rounded-full', STATUS_DOT[side.status])} />
            {STATUS_LABEL[side.status]}
          </dd>
        </div>
        <div className="grid gap-0.5">
          <dt className="text-muted-foreground">Último contacto</dt>
          <dd>{formatRelative(side.lastContactAt ?? side.createdAt)}</dd>
        </div>
      </dl>
    </div>
  )
}

function MergePreview({
  targetId,
  sourceId,
  onSwap,
  understood,
  onUnderstood,
}: {
  targetId: string
  sourceId: string
  onSwap: () => void
  understood: boolean
  onUnderstood: (v: boolean) => void
}) {
  const preview = useQuery(mergePreviewQuery(targetId, sourceId))
  const reduce = useReducedMotion()
  const checkId = useId()
  if (preview.isPending) {
    return (
      <div className="grid gap-3 sm:grid-cols-2" aria-busy="true">
        <Skeleton className="h-36 rounded-2xl" />
        <Skeleton className="h-36 rounded-2xl" />
      </div>
    )
  }
  if (!preview.data) {
    return (
      <p className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">
        No se pudo preparar la unión. Vuelve a intentarlo.
      </p>
    )
  }
  const { target, source, moves, warnings } = preview.data
  const items = [
    {
      icon: MessagesSquare,
      show: moves.messages > 0 || moves.conversations > 0,
      text: `${moves.messages} ${moves.messages === 1 ? 'mensaje' : 'mensajes'} en ${moves.conversations} ${moves.conversations === 1 ? 'conversación' : 'conversaciones'}`,
    },
    { icon: Brain, show: moves.memory, text: 'Memoria del Empleado IA (perfil y resumen)' },
    {
      icon: CalendarClock,
      show: moves.appointments > 0,
      text: `${moves.appointments} ${moves.appointments === 1 ? 'cita' : 'citas'}`,
    },
    {
      icon: Siren,
      show: moves.escalations > 0,
      text: `${moves.escalations} ${moves.escalations === 1 ? 'escalación' : 'escalaciones'}`,
    },
    {
      icon: Eye,
      show: moves.propertyViews > 0,
      text: `${moves.propertyViews} ${moves.propertyViews === 1 ? 'propiedad vista' : 'propiedades vistas'}`,
    },
  ].filter((i) => i.show)

  return (
    <div className="grid gap-4">
      <AnimatePresence mode="popLayout" initial={false}>
        <m.div
          key={`${target.id}:${source.id}`}
          initial={reduce ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduce ? undefined : { opacity: 0, y: -6 }}
          transition={{ duration: 0.18 }}
          className="grid items-stretch gap-3 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]"
        >
          <SideCard side={target} kind="keep" />
          <div className="flex items-center justify-center">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onSwap}
              className="gap-1.5 text-muted-foreground"
              aria-label="Conservar el otro cliente como principal"
            >
              <ArrowLeftRight className="size-4" aria-hidden="true" />
              <span className="sm:sr-only">Conservar el otro</span>
            </Button>
          </div>
          <SideCard side={source} kind="merge" />
        </m.div>
      </AnimatePresence>

      <div className="grid gap-2 rounded-2xl border bg-card p-4">
        <p className="font-medium text-sm">Pasa al cliente que se conserva</p>
        {items.length ? (
          <ul className="flex flex-wrap gap-2">
            {items.map(({ icon: Icon, text }) => (
              <li
                key={text}
                className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-1 text-xs"
              >
                <Icon className="size-3.5 text-muted-foreground" aria-hidden="true" />
                {text}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground text-xs">Este cliente aún no tiene historial.</p>
        )}
        <p className="text-muted-foreground text-xs">
          Si vuelve a escribir por {CHANNEL_LABEL[source.channel]}, lo atiende este mismo cliente.
        </p>
      </div>

      {warnings.length > 0 && (
        <ul className="grid gap-1.5 rounded-2xl border border-warning/40 bg-warning/10 p-4 text-sm">
          {warnings.map((w) => (
            <li key={w} className="flex gap-2">
              <TriangleAlert
                className="mt-0.5 size-4 shrink-0 text-warning-foreground dark:text-warning"
                aria-hidden="true"
              />
              <span>{w}</span>
            </li>
          ))}
        </ul>
      )}

      <div className="flex items-start gap-3 rounded-2xl border p-4">
        <Checkbox
          id={checkId}
          checked={understood}
          onCheckedChange={(v) => onUnderstood(v === true)}
          className="mt-0.5"
        />
        <Label htmlFor={checkId} className="grid gap-0.5 font-normal leading-snug">
          <span className="font-medium">
            Son la misma persona y entiendo que no se puede deshacer
          </span>
          <span className="text-muted-foreground text-xs">
            {leadDisplayName(source)} deja de existir como cliente aparte; la unión queda en la
            auditoría.
          </span>
        </Label>
      </div>
    </div>
  )
}
