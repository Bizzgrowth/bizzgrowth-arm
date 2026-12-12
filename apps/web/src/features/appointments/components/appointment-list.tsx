import type { AppointmentItem } from '@inmobiliaria/contracts'
import { Link } from '@tanstack/react-router'
import { House, Phone } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { useMemo } from 'react'
import { ContactAvatar } from '@/components/shared/contact-avatar/contact-avatar'
import { NoPhoneBadge } from '@/components/shared/no-phone-badge'
import { formatPhone } from '@/components/shared/phone-input'
import { RowActionsMenu } from '@/components/shared/row-actions-menu'
import { ActionContextMenu } from '@/components/ui/action-menu'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { SimpleTooltip } from '@/components/ui/tooltip'
import { formatTime } from '@/features/properties/format'
import { cn, initials } from '@/lib/utils'
import { listItem, spring } from '@/motion/presets'
import { formatLongDay, todayYmd, zonedParts } from '../datetime'
import { useAppointmentMark } from '../new-marks'
import { needsOutcome } from '../status'
import { useAppointmentActions } from '../use-appointment-actions'
import { AppointmentNewBadge } from './appointment-new-badge'
import { AppointmentStatusBadge } from './appointment-status-badge'
import { PropertyUnavailableBadge } from './property-unavailable-notice'

function groupByDay(items: AppointmentItem[]) {
  const groups = new Map<string, AppointmentItem[]>()
  for (const a of items) {
    const day = zonedParts(a.scheduledAt).date
    const list = groups.get(day) ?? []
    list.push(a)
    groups.set(day, list)
  }
  return [...groups.entries()]
}

const endIso = (a: AppointmentItem) =>
  new Date(Date.parse(a.scheduledAt) + a.durationMinutes * 60_000).toISOString()

/** Listado agrupado por día con cabeceras fijas al hacer scroll. */
export function AppointmentList({ items }: { items: AppointmentItem[] }) {
  const groups = useMemo(() => groupByDay(items), [items])
  const today = todayYmd()
  return (
    <div className="grid gap-6">
      {groups.map(([day, list]) => (
        <section key={day} aria-labelledby={`day-${day}`}>
          <h2
            id={`day-${day}`}
            className="sticky top-16 z-10 -mx-1 mb-2 flex items-center gap-2 bg-background/90 px-1 py-2 font-semibold text-sm backdrop-blur"
          >
            {formatLongDay(day)}
            {day === today && (
              <span className="rounded-full bg-primary px-2 py-0.5 font-medium text-[0.6875rem] text-primary-foreground">
                Hoy
              </span>
            )}
            <span className="font-normal text-muted-foreground">· {list.length}</span>
          </h2>
          <ul className="grid gap-2">
            <AnimatePresence initial={false}>
              {list.map((a) => (
                <m.li
                  key={a.id}
                  layout
                  variants={listItem}
                  initial="hidden"
                  animate="visible"
                  exit="exit"
                  transition={spring.layout}
                >
                  <AppointmentRow appointment={a} />
                </m.li>
              ))}
            </AnimatePresence>
          </ul>
        </section>
      ))}
    </div>
  )
}

function AppointmentRow({ appointment: a }: { appointment: AppointmentItem }) {
  const leadName = a.lead.name ?? formatPhone(a.lead.phone)
  const past = Date.parse(a.scheduledAt) < Date.now()
  const mark = useAppointmentMark(a.id)
  const { entries, dialogs } = useAppointmentActions(a)
  return (
    <>
      <ActionContextMenu entries={entries}>
        <article
          data-new={mark ? '' : undefined}
          className={cn(
            'group relative grid gap-3 rounded-2xl border bg-card p-3.5 shadow-xs sm:grid-cols-[8rem_3.5rem_1fr_auto] sm:items-center sm:gap-4',
            'transition-[translate,box-shadow,border-color] duration-300 ease-(--ease-out-expo) hover:-translate-y-0.5 hover:border-ring/30 hover:shadow-md motion-reduce:hover:translate-y-0',
            (a.status === 'cancelled' || a.status === 'no_show') && !mark && 'opacity-75',
            // Llegó desde la última visita (borde y fondo de marca, sin moverse de sitio).
            mark && 'border-primary/30 bg-primary/5 dark:bg-primary/10',
          )}
        >
          <Link
            to="/appointments/$id"
            params={{ id: a.id }}
            className="absolute inset-0 rounded-2xl focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40"
            aria-label={`Cita con ${leadName} a las ${formatTime(a.scheduledAt)}`}
          />

          {/* Móvil (A-1): estado y acciones arriba, la hora abajo. En escritorio: columnas. */}
          <div className="flex items-center justify-between gap-2 sm:order-4 sm:justify-end">
            <span className="flex flex-wrap items-center gap-1.5">
              {mark && <AppointmentNewBadge mark={mark} />}
              <AppointmentStatusBadge status={a.status} />
              {needsOutcome(a) && <Badge variant="warning">Sin resultado</Badge>}
            </span>
            <div className="relative z-10 flex items-center gap-1">
              {a.assignedUser && (
                <SimpleTooltip label={`Asesor: ${a.assignedUser.fullName}`}>
                  <Avatar className="size-7">
                    {a.assignedUser.avatarUrl && (
                      <AvatarImage src={a.assignedUser.avatarUrl} alt="" />
                    )}
                    <AvatarFallback className="text-[0.625rem]">
                      {initials(a.assignedUser.fullName)}
                    </AvatarFallback>
                  </Avatar>
                </SimpleTooltip>
              )}
              <RowActionsMenu entries={entries} label={`Acciones de la cita con ${leadName}`} />
            </div>
          </div>

          <div
            className={cn(
              'flex items-baseline gap-2 whitespace-nowrap sm:order-1 sm:grid sm:gap-0.5',
              past && 'text-muted-foreground',
            )}
          >
            <span className="font-display font-semibold text-lg tabular-nums leading-none">
              {formatTime(a.scheduledAt)}
            </span>
            <span className="text-muted-foreground text-xs tabular-nums sm:whitespace-normal">
              {/* Si no cabe en una línea, se parte entre la hora y la duración (nunca «min» suelto). */}
              <span className="whitespace-nowrap">hasta {formatTime(endIso(a))}</span>{' '}
              <span className="whitespace-nowrap">· {a.durationMinutes} min</span>
            </span>
          </div>

          <div className="hidden size-14 overflow-hidden rounded-xl bg-muted sm:order-2 sm:block">
            {a.property?.coverImage ? (
              <img
                src={a.property.coverImage}
                alt=""
                loading="lazy"
                className="size-full object-cover transition-transform duration-500 ease-(--ease-out-expo) group-hover:scale-105"
              />
            ) : (
              <span className="flex size-full items-center justify-center text-muted-foreground">
                <House className="size-5" aria-hidden="true" />
              </span>
            )}
          </div>

          <div className="grid min-w-0 gap-1 sm:order-3">
            <p className="flex min-w-0 items-center gap-2 font-semibold">
              <ContactAvatar size="sm" contact={{ ...a.lead, channelHandle: null }} />
              <span className="truncate">{leadName}</span>
              {!a.lead.phone && <NoPhoneBadge compact />}
            </p>
            <p className="flex min-w-0 items-center gap-1.5 text-muted-foreground text-sm">
              {a.property ? (
                <>
                  <House className="size-3.5 shrink-0 sm:hidden" aria-hidden="true" />
                  <span className="truncate">{a.property.title}</span>
                  {a.property.propertyCode && (
                    <span className="shrink-0 text-xs tabular-nums">
                      · {a.property.propertyCode}
                    </span>
                  )}
                </>
              ) : (
                <span className="inline-flex items-center gap-1.5">
                  <Phone className="size-3.5" aria-hidden="true" />
                  {a.lead.phone ? `${formatPhone(a.lead.phone)} · ` : ''}sin propiedad
                </span>
              )}
            </p>
            {a.propertyUnavailable && <PropertyUnavailableBadge className="w-fit" />}
          </div>
        </article>
      </ActionContextMenu>
      {dialogs}
    </>
  )
}

export function AppointmentListSkeleton() {
  return (
    <div className="grid gap-6" aria-hidden="true">
      {[3, 2].map((n, g) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: placeholders estáticos
        <div key={g} className="grid gap-2">
          <Skeleton className="my-2 h-4 w-48" />
          {Array.from({ length: n }, (_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: placeholders estáticos
            <div key={i} className="flex items-center gap-4 rounded-2xl border bg-card p-3.5">
              <div className="grid w-20 gap-1.5">
                <Skeleton className="h-5 w-14" />
                <Skeleton className="h-3 w-20" />
              </div>
              <Skeleton className="hidden size-14 rounded-xl sm:block" />
              <div className="grid flex-1 gap-2">
                <Skeleton className="h-4 w-2/5" />
                <Skeleton className="h-3.5 w-3/5" />
              </div>
              <Skeleton className="h-6 w-24 rounded-full" />
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}
