import type { LeadListItem } from '@inmobiliaria/contracts'
import { Link } from '@tanstack/react-router'
import { Clock, Search, Siren } from 'lucide-react'
import { m } from 'motion/react'
import { memo } from 'react'
import { ContactAvatar } from '@/components/shared/contact-avatar/contact-avatar'
import { EmployeeIaIcon, EmployeeIaPausedIcon } from '@/components/shared/employee-ia-icon'
import { RowActionsMenu } from '@/components/shared/row-actions-menu'
import { ActionContextMenu } from '@/components/ui/action-menu'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { formatCOPShort, formatRelative } from '@/features/properties/format'
import { cn, initials } from '@/lib/utils'
import { listItem } from '@/motion/presets'
import {
  leadContactLine,
  leadDisplayName,
  OPERATION_LABEL,
  PROPERTY_TYPE_LABEL,
  SOURCE_LABEL,
  SOURCE_VARIANT,
  scoreTone,
} from '../labels'
import { useLeadActions } from '../use-lead-actions'
import { HandledByChip } from './handled-by-chip'
import { LeadReviewBadges } from './lead-review-badges'
import { LeadStatusMenu } from './lead-status-menu'
import { OverPlanBadge } from './over-plan-badge'

/** Etiqueta que marca a los leads captados/atendidos por el asistente. */
export const BOT_TAG = 'bot'

/** "Apartamento · Arriendo · Laureles · hasta $3,5 M" a partir de las preferencias. */
export function leadInterest(lead: Pick<LeadListItem, 'preferences'>): string | null {
  const p = lead.preferences
  const parts = [
    p.property_type?.map((t) => PROPERTY_TYPE_LABEL[t]).join(' / '),
    p.operation_type ? OPERATION_LABEL[p.operation_type] : undefined,
    p.zones?.length ? p.zones.slice(0, 2).join(', ') : p.city,
    p.budget_max ? `hasta ${formatCOPShort(p.budget_max)}` : undefined,
  ].filter(Boolean)
  return parts.length ? parts.join(' · ') : null
}

/** Asesor asignado: avatar con su nombre en un tooltip (o "Sin asignar"). */
export function LeadAdvisor({
  user,
  withName = false,
}: {
  user: LeadListItem['assignedUser']
  withName?: boolean
}) {
  if (!user) return <span className="text-muted-foreground text-xs italic">Sin asignar</span>
  const avatar = (
    <Avatar className="size-6 ring-2 ring-card">
      {user.avatarUrl && <AvatarImage src={user.avatarUrl} alt="" />}
      <AvatarFallback className="text-[0.625rem]">{initials(user.fullName)}</AvatarFallback>
    </Avatar>
  )
  if (withName)
    return (
      <span className="inline-flex min-w-0 items-center gap-2">
        {avatar}
        <span className="truncate">{user.fullName}</span>
      </span>
    )
  return (
    <span
      className="relative z-10 inline-flex"
      title={`Asesor: ${user.fullName}`}
      role="img"
      aria-label={`Asesor: ${user.fullName}`}
    >
      {avatar}
    </span>
  )
}

/** Puntaje 0–100 con su tono. */
export function LeadScore({ score, className }: { score: number; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-baseline gap-0.5 rounded-md px-1.5 py-0.5 font-semibold text-xs tabular-nums',
        scoreTone(score),
        className,
      )}
      title={`Puntaje ${score} de 100`}
    >
      {score}
      <span className="sr-only"> de 100 puntos</span>
    </span>
  )
}

/** Tarjeta de lead de la vista de cuadrícula (misma familia visual que la de propiedades). */
/** Memoizada: solo se vuelve a pintar si cambian sus datos. */
export const LeadCard = memo(function LeadCard({
  lead,
  canWrite,
  index = 0,
}: {
  lead: LeadListItem
  canWrite: boolean
  index?: number
}) {
  const name = leadDisplayName(lead)
  const interest = leadInterest(lead)
  const fromBot = lead.tags.includes(BOT_TAG)
  const tags = lead.tags.filter((t) => t !== BOT_TAG)
  const { entries, dialog } = useLeadActions(lead)
  return (
    <>
      <ActionContextMenu entries={entries}>
        <m.article
          layout="position"
          variants={listItem}
          initial="hidden"
          animate="visible"
          exit="exit"
          transition={{ delay: Math.min(index, 8) * 0.03 }}
          aria-label={name}
          className={cn(
            'group relative flex flex-col gap-3 rounded-2xl border bg-card p-4 shadow-sm',
            'transition-[translate,box-shadow,border-color] duration-300 ease-(--ease-out-expo)',
            'focus-within:border-ring/40 hover:-translate-y-1 hover:border-ring/30 hover:shadow-lg motion-reduce:hover:translate-y-0',
            lead.hasCriticalEscalation && 'border-destructive/40',
          )}
        >
          <div className="flex items-start gap-3">
            {/* La foto guardada del contacto (la misma de la Bandeja) o sus iniciales. */}
            <ContactAvatar
              contact={lead}
              className="transition-transform duration-300 ease-(--ease-spring) group-hover:scale-105"
            />
            <div className="grid min-w-0 flex-1 gap-0.5">
              <h2 className="truncate font-semibold text-sm leading-snug">
                <Link
                  to="/leads/$id"
                  params={{ id: lead.id }}
                  className="outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-[3px] focus-visible:after:ring-ring/40"
                >
                  {name}
                </Link>
              </h2>
              {lead.name && (
                <p className="truncate text-muted-foreground text-xs tabular-nums">
                  {leadContactLine(lead)}
                </p>
              )}
            </div>
            <LeadScore score={lead.score} className="shrink-0" />
          </div>

          {interest && (
            <p className="flex min-w-0 items-center gap-1.5 text-muted-foreground text-xs">
              <Search className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">
                <span className="sr-only">Busca: </span>
                {interest}
              </span>
            </p>
          )}

          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant={SOURCE_VARIANT[lead.source]}>{SOURCE_LABEL[lead.source]}</Badge>
            {/* Quién atiende de verdad; sin respuestas aún, la marca «Empleado IA» del alta. */}
            {lead.handledBy ? (
              <HandledByChip handledBy={lead.handledBy} />
            ) : (
              fromBot && (
                <Badge variant="soft">
                  <EmployeeIaIcon />
                  Empleado IA
                </Badge>
              )
            )}
            {lead.hasCriticalEscalation && (
              <Badge variant="destructive">
                <Siren />
                Urgente
              </Badge>
            )}
            {lead.botPaused && (
              <Badge variant="warning">
                <EmployeeIaPausedIcon />
                Empleado IA en pausa
              </Badge>
            )}
            {lead.overPlan && <OverPlanBadge compact />}
            <LeadReviewBadges lead={lead} compact />
            {tags.slice(0, 2).map((t) => (
              <Badge key={t} variant="outline" className="max-w-28 truncate">
                {t}
              </Badge>
            ))}
            {tags.length > 2 && (
              <span className="text-muted-foreground text-xs">+{tags.length - 2}</span>
            )}
          </div>

          <div className="mt-auto flex items-center gap-2 border-t pt-3">
            <LeadStatusMenu lead={lead} canWrite={canWrite} />
            <span
              className="ml-auto inline-flex min-w-0 items-center gap-1 text-muted-foreground text-xs"
              title="Último contacto"
            >
              <Clock className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="sr-only">Último contacto: </span>
              <span className="truncate">
                {formatRelative(lead.lastContactAt ?? lead.createdAt)}
              </span>
            </span>
            <LeadAdvisor user={lead.assignedUser} />
            <RowActionsMenu
              entries={entries}
              label={`Acciones de ${name}`}
              className="-mr-1.5 size-7"
            />
          </div>
        </m.article>
      </ActionContextMenu>
      {dialog}
    </>
  )
})

export function LeadCardSkeleton() {
  return (
    <div
      className="flex h-[12.5rem] flex-col gap-3 rounded-2xl border bg-card p-4 shadow-sm"
      aria-hidden="true"
    >
      <div className="flex items-start gap-3">
        <Skeleton className="size-10 rounded-full" />
        <div className="grid flex-1 gap-1.5">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-3 w-1/2" />
        </div>
        <Skeleton className="h-5 w-8" />
      </div>
      <Skeleton className="h-3 w-3/4" />
      <div className="flex gap-1.5">
        <Skeleton className="h-5 w-16 rounded-full" />
        <Skeleton className="h-5 w-12 rounded-full" />
      </div>
      <div className="mt-auto flex items-center gap-2 border-t pt-3">
        <Skeleton className="h-7 w-24 rounded-full" />
        <Skeleton className="ml-auto h-3 w-16" />
        <Skeleton className="size-6 rounded-full" />
      </div>
    </div>
  )
}
