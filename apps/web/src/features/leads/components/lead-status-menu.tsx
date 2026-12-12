import type { LeadListItem, LeadStatus } from '@inmobiliaria/contracts'
import { ChevronDown } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import { statusChangeText } from '../activity-labels'
import { leadDisplayName, STATUS_DOT, STATUS_LABEL } from '../labels'
import { useChangeLeadStatus } from '../mutations'
import { LEAD_STATUS_ORDER } from '../search'

const PILL =
  'relative z-10 inline-flex h-7 max-w-full items-center gap-1.5 rounded-full border bg-card px-2.5 font-medium text-xs'

/** Estado del lead como píldora (solo lectura). `title`: quién lo cambió y cuándo. */
export function LeadStatusPill({
  status,
  title,
  className,
}: {
  status: LeadStatus
  title?: string
  className?: string
}) {
  return (
    <span className={cn(PILL, className)} title={title}>
      <span className={cn('size-2 shrink-0 rounded-full', STATUS_DOT[status])} aria-hidden="true" />
      {STATUS_LABEL[status]}
    </span>
  )
}

/**
 * Píldora de estado que abre un menú para cambiarlo (tarjeta y fila del listado). Va por encima
 * del enlace que cubre la tarjeta/fila (`z-10`), así que no abre el detalle al usarla.
 */
export function LeadStatusMenu({
  lead,
  canWrite,
  className,
}: {
  lead: Pick<LeadListItem, 'id' | 'status' | 'name' | 'phone' | 'statusChange'>
  canWrite: boolean
  className?: string
}) {
  const change = useChangeLeadStatus()
  // Quién lo marcó y cuándo (tooltip; también arriba del menú, visible en táctil).
  const who = lead.statusChange ? statusChangeText(lead.statusChange) : null
  const title = who ? `${STATUS_LABEL[lead.status]} · ${who}` : undefined
  if (!canWrite) return <LeadStatusPill status={lead.status} title={title} className={className} />
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          PILL,
          'cursor-pointer outline-none transition-colors duration-150 hover:border-ring/40 hover:bg-accent',
          'focus-visible:ring-[3px] focus-visible:ring-ring/30 data-[state=open]:border-ring/50',
          className,
        )}
        aria-label={`Estado de ${leadDisplayName(lead)}: ${STATUS_LABEL[lead.status]}. Cambiar estado`}
        title={title}
      >
        <span
          className={cn('size-2 shrink-0 rounded-full', STATUS_DOT[lead.status])}
          aria-hidden="true"
        />
        <span className="truncate">{STATUS_LABEL[lead.status]}</span>
        <ChevronDown className="size-3.5 shrink-0 opacity-60" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuLabel className="grid gap-0.5">
          Cambiar estado
          {who && (
            <span className="font-normal text-muted-foreground text-xs first-letter:uppercase">
              {who}
            </span>
          )}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuRadioGroup
          value={lead.status}
          onValueChange={(v) => {
            if (v !== lead.status) change.mutate({ id: lead.id, status: v as LeadStatus })
          }}
        >
          {LEAD_STATUS_ORDER.map((s) => (
            <DropdownMenuRadioItem key={s} value={s}>
              <span className={cn('size-2 rounded-full', STATUS_DOT[s])} aria-hidden="true" />
              {STATUS_LABEL[s]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
