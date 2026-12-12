import type { EscalationListItem } from '@inmobiliaria/contracts'
import { Link } from '@tanstack/react-router'
import { Building2, Paperclip, Phone, UserRound } from 'lucide-react'
import { m } from 'motion/react'
import { memo, useState } from 'react'
import { EmployeeIaIcon } from '@/components/shared/employee-ia-icon'
import { formatPhone, formatRelative } from '@/components/shared/formatters'
import { RowActionsMenu } from '@/components/shared/row-actions-menu'
import { ActionContextMenu } from '@/components/ui/action-menu'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { ESCALATION_CATEGORY_LABELS, escalationReasonLabel } from '@/lib/labels'
import { cn, initials } from '@/lib/utils'
import { listItem, spring } from '@/motion/presets'
import { useEscalationRowActions } from '../use-escalation-row-actions'
import { PriorityBadge, priorityStripe, StatusBadge } from './escalation-badges'
import { ResolveEscalationDialog } from './resolve-dialogs'

/** @deprecated Usa `escalationReasonLabel` de `@/lib/labels`. */
export const reasonLabel = escalationReasonLabel

/** Fila del listado: entra/sale con `listItem` y reacomoda con `layout`; resalta si es nueva. */
/** Memoizada: solo se vuelve a pintar si cambian sus datos. */
export const EscalationRow = memo(function EscalationRow({
  item,
  fresh = false,
  showStatus = false,
}: {
  item: EscalationListItem
  fresh?: boolean
  showStatus?: boolean
}) {
  const [resolving, setResolving] = useState(false)
  const entries = useEscalationRowActions(item, { onResolve: () => setResolving(true) })
  return (
    <ActionContextMenu entries={entries}>
      <m.li
        layout="position"
        variants={listItem}
        initial="hidden"
        animate="visible"
        exit="exit"
        transition={{ layout: spring.layout }}
        className="relative"
      >
        <Link
          to="/escalations/$id"
          params={{ id: item.id }}
          className={cn(
            'group relative flex items-stretch gap-4 overflow-hidden rounded-xl border bg-card py-3.5 pr-14 pl-4 shadow-xs outline-none',
            'transition-[translate,box-shadow,border-color] duration-200 ease-(--ease-out-expo)',
            'hover:-translate-y-px hover:border-ring/30 hover:shadow-md focus-visible:ring-[3px] focus-visible:ring-ring/30',
            'motion-reduce:hover:translate-y-0',
            fresh && 'border-primary/50 ring-4 ring-primary/15',
          )}
        >
          <span
            aria-hidden="true"
            className={cn('absolute inset-y-0 left-0 w-1', priorityStripe[item.priority])}
          />
          {fresh && (
            <m.span
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-primary/8"
              initial={{ opacity: 1 }}
              animate={{ opacity: 0 }}
              transition={{ duration: 2.4, ease: 'easeOut' }}
            />
          )}
          <div className="grid min-w-0 flex-1 gap-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono font-semibold text-muted-foreground text-xs tracking-wide">
                {item.ticketNumber ?? 'ESC'}
              </span>
              <PriorityBadge priority={item.priority} />
              {showStatus && <StatusBadge status={item.status} />}
              {item.problemCategory && (
                <span className="rounded-full bg-muted px-2 py-0.5 text-muted-foreground text-xs">
                  {ESCALATION_CATEGORY_LABELS[item.problemCategory]}
                </span>
              )}
              {item.origin === 'automatic' && (
                <span className="inline-flex items-center gap-1 text-muted-foreground text-xs">
                  <EmployeeIaIcon className="size-3.5" aria-hidden="true" />
                  Empleado IA
                </span>
              )}
              {fresh && (
                <span className="rounded-full bg-primary px-2 py-0.5 font-medium text-[0.6875rem] text-primary-foreground">
                  Nueva
                </span>
              )}
            </div>
            <p className="truncate font-medium text-sm">{escalationReasonLabel(item.reason)}</p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground text-xs">
              {item.lead && (
                <span className="inline-flex min-w-0 items-center gap-1">
                  <Phone className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">
                    {item.lead.name ?? 'Sin nombre'} · {formatPhone(item.lead.phone)}
                  </span>
                </span>
              )}
              {item.property && (
                <span className="inline-flex min-w-0 items-center gap-1">
                  <Building2 className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">
                    {item.property.propertyCode ? `${item.property.propertyCode} · ` : ''}
                    {item.property.title}
                  </span>
                </span>
              )}
              {item.attachmentsCount > 0 && (
                <span className="inline-flex items-center gap-1">
                  <Paperclip className="size-3.5" aria-hidden="true" />
                  {item.attachmentsCount}
                  <span className="sr-only">adjuntos</span>
                </span>
              )}
            </div>
          </div>
          <div className="hidden shrink-0 flex-col items-end justify-between gap-2 sm:flex">
            <time dateTime={item.createdAt} className="text-muted-foreground text-xs">
              {formatRelative(item.createdAt)}
            </time>
            {item.assignedUser ? (
              <span className="inline-flex items-center gap-2 text-xs">
                <Avatar className="size-6">
                  {item.assignedUser.avatarUrl && (
                    <AvatarImage src={item.assignedUser.avatarUrl} alt="" />
                  )}
                  <AvatarFallback className="text-[0.625rem]">
                    {initials(item.assignedUser.fullName)}
                  </AvatarFallback>
                </Avatar>
                <span className="max-w-32 truncate">{item.assignedUser.fullName}</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-muted-foreground text-xs">
                <UserRound className="size-3.5" aria-hidden="true" />
                Sin asignar
              </span>
            )}
          </div>
        </Link>
        <RowActionsMenu
          entries={entries}
          label={`Acciones de la escalación ${item.ticketNumber ?? ''}`.trim()}
          className="absolute top-1/2 right-3 -translate-y-1/2"
        />
        {resolving && (
          <ResolveEscalationDialog escalationId={item.id} open onOpenChange={setResolving} />
        )}
      </m.li>
    </ActionContextMenu>
  )
})

/** Fila en carga con el mismo alto que la real. */
export function EscalationRowSkeleton() {
  return (
    <li
      className="flex items-center gap-4 rounded-xl border bg-card px-4 py-3.5"
      aria-hidden="true"
    >
      <div className="grid flex-1 gap-2">
        <div className="flex gap-2">
          <span className="skeleton-surface h-5 w-20 rounded" />
          <span className="skeleton-surface h-5 w-16 rounded-full" />
        </div>
        <span className="skeleton-surface h-4 w-2/3 rounded" />
        <span className="skeleton-surface h-3 w-1/2 rounded" />
      </div>
      <div className="hidden gap-2 sm:grid">
        <span className="skeleton-surface h-3 w-16 justify-self-end rounded" />
        <span className="skeleton-surface h-6 w-28 rounded-full" />
      </div>
    </li>
  )
}
