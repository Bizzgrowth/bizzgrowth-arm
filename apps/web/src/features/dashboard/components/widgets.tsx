import type { DashboardStats, EscalationListItem } from '@inmobiliaria/contracts'
import { Link } from '@tanstack/react-router'
import {
  ArrowRight,
  CalendarDays,
  Inbox,
  type LucideIcon,
  PartyPopper,
  Siren,
  UserPlus,
  Users,
} from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { ContactAvatar } from '@/components/shared/contact-avatar/contact-avatar'
import { formatPhone, formatRelative, formatTime } from '@/components/shared/formatters'
import { Button } from '@/components/ui/button'
import { AppointmentStatusBadge } from '@/features/appointments/components/appointment-status-badge'
import { PriorityBadge } from '@/features/escalations/components/escalation-badges'
import { escalationReasonLabel, LEAD_STATUS_LABELS } from '@/lib/labels'
import { cn } from '@/lib/utils'
import { listItem, spring } from '@/motion/presets'
import { statusFill } from './lead-funnel'
import { MenuLink } from './menu-link'
import { Panel, PanelEmpty, RowsSkeleton } from './panel'
import { PendingOutcomeLink } from './pending-outcome-link'

const rowLink =
  '-mx-2 flex items-center gap-3 rounded-xl px-2 py-2 outline-none transition-colors hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/30'

function SeeAll({ to, label }: { to: '/leads' | '/appointments' | '/escalations'; label: string }) {
  return (
    <Button variant="ghost" size="sm" asChild>
      <Link to={to}>
        {label}
        <ArrowRight />
      </Link>
    </Button>
  )
}

const dayFmt = new Intl.DateTimeFormat('es-CO', { weekday: 'short' })

function dayLabel(iso: string): string {
  const d = new Date(iso)
  const today = new Date()
  const tomorrow = new Date()
  tomorrow.setDate(today.getDate() + 1)
  if (d.toDateString() === today.toDateString()) return 'Hoy'
  if (d.toDateString() === tomorrow.toDateString()) return 'Mañana'
  const w = dayFmt.format(d).replace('.', '')
  return w.charAt(0).toUpperCase() + w.slice(1)
}

/** Próximas citas (de la API de estadísticas): fecha destacada, lead, inmueble y estado. */
export function UpcomingAppointments({
  items,
  loading,
}: {
  items?: DashboardStats['upcomingAppointments']
  loading: boolean
}) {
  return (
    <Panel
      title="Próximas citas"
      description="Las siguientes visitas en la agenda"
      action={<SeeAll to="/appointments" label="Agenda" />}
    >
      {loading ? (
        <RowsSkeleton rows={4} />
      ) : !items?.length ? (
        <PanelEmpty icon={<CalendarDays />} text="No hay visitas programadas." />
      ) : (
        <ol className="grid gap-1">
          {items.map((a) => {
            const d = new Date(a.scheduledAt)
            const today = d.toDateString() === new Date().toDateString()
            return (
              <li key={a.id}>
                <MenuLink
                  link={{ to: '/appointments/$id', params: { id: a.id } }}
                  label={`Acciones de la cita de ${a.leadName ?? 'un lead'}`}
                  className={rowLink}
                >
                  <span
                    className={cn(
                      'flex w-14 shrink-0 flex-col items-center rounded-xl py-1.5 leading-tight',
                      today
                        ? 'bg-gold/20 text-gold-foreground dark:text-gold'
                        : 'bg-primary/8 text-primary',
                    )}
                  >
                    <span className="font-medium text-[0.625rem] uppercase tracking-wide">
                      {dayLabel(a.scheduledAt)}
                    </span>
                    <span className="font-display font-semibold text-lg tabular-nums">
                      {d.getDate()}
                    </span>
                  </span>
                  <ContactAvatar
                    size="sm"
                    contact={{
                      id: a.leadId,
                      name: a.leadName,
                      phone: a.phone,
                      channelHandle: null,
                      channel: a.leadChannel,
                      avatarUrl: a.avatarUrl,
                    }}
                  />
                  <span className="grid min-w-0 flex-1">
                    <span className="truncate font-medium text-sm">
                      {a.leadName ?? (a.phone ? formatPhone(a.phone) : 'Lead sin nombre')}
                    </span>
                    <span className="truncate text-muted-foreground text-xs">
                      {formatTime(a.scheduledAt)} · {a.propertyTitle ?? 'Sin inmueble'}
                    </span>
                  </span>
                  <AppointmentStatusBadge status={a.status} className="hidden @sm:inline-flex" />
                </MenuLink>
              </li>
            )
          })}
        </ol>
      )}
      <PendingOutcomeLink />
    </Panel>
  )
}

/** Leads más recientes con avatar de iniciales, origen temporal y estado. */
export function RecentLeads({
  items,
  loading,
}: {
  items?: DashboardStats['recentLeads']
  loading: boolean
}) {
  return (
    <Panel
      title="Leads recientes"
      description="Los últimos clientes que llegaron"
      action={<SeeAll to="/leads" label="Ver todos" />}
    >
      {loading ? (
        <RowsSkeleton rows={5} />
      ) : !items?.length ? (
        <PanelEmpty icon={<Users />} text="Cuando lleguen clientes los verás aquí." />
      ) : (
        <ul className="grid gap-1">
          {items.map((l) => (
            <li key={l.id}>
              <MenuLink
                link={{ to: '/leads/$id', params: { id: l.id } }}
                label={`Acciones de ${l.name ?? formatPhone(l.phone)}`}
                className={rowLink}
              >
                <ContactAvatar
                  size="sm"
                  contact={{
                    id: l.id,
                    name: l.name,
                    phone: l.phone,
                    channelHandle: null,
                    channel: l.channel,
                    avatarUrl: l.avatarUrl,
                  }}
                />
                <span className="grid min-w-0 flex-1">
                  <span className="truncate font-medium text-sm">
                    {l.name ?? (l.phone ? formatPhone(l.phone) : 'Cliente de WhatsApp')}
                  </span>
                  <span className="truncate text-muted-foreground text-xs">
                    {formatRelative(l.createdAt)}
                  </span>
                </span>
                <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs">
                  <span
                    className="size-1.5 rounded-full"
                    style={{ background: statusFill(l.status).bg }}
                    aria-hidden="true"
                  />
                  {LEAD_STATUS_LABELS[l.status]}
                </span>
              </MenuLink>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

/** Escalaciones abiertas o en gestión (las más prioritarias primero). */
export function OpenEscalationsWidget({
  items,
  total,
  loading,
}: {
  items?: EscalationListItem[]
  total?: number
  loading: boolean
}) {
  return (
    <Panel
      title="Escalaciones pendientes"
      description={total ? `${total} sin resolver` : 'Casos que necesitan a tu equipo'}
      action={<SeeAll to="/escalations" label="Ver todas" />}
    >
      {loading ? (
        <RowsSkeleton rows={3} />
      ) : !items?.length ? (
        <PanelEmpty
          icon={<PartyPopper />}
          text="Todo bajo control: no hay escalaciones pendientes."
        />
      ) : (
        <ul className="grid gap-1">
          <AnimatePresence initial={false}>
            {items.map((e) => (
              <m.li
                key={e.id}
                layout="position"
                variants={listItem}
                initial="hidden"
                animate="visible"
                exit="exit"
                transition={{ layout: spring.layout }}
              >
                <MenuLink
                  link={{ to: '/escalations/$id', params: { id: e.id } }}
                  label={`Acciones de la escalación ${e.ticketNumber}`}
                  className={rowLink}
                >
                  <span
                    className={cn(
                      'flex size-9 shrink-0 items-center justify-center rounded-full',
                      e.priority === 'critical'
                        ? 'bg-destructive/10 text-destructive'
                        : e.priority === 'high'
                          ? 'bg-warning/20 text-warning-foreground dark:text-warning'
                          : 'bg-muted text-muted-foreground',
                    )}
                  >
                    <Siren className="size-4" aria-hidden="true" />
                  </span>
                  <span className="grid min-w-0 flex-1">
                    <span className="truncate font-medium text-sm">
                      {escalationReasonLabel(e.reason)}
                    </span>
                    <span className="truncate text-muted-foreground text-xs">
                      {e.ticketNumber} · {e.lead?.name ?? e.lead?.phone ?? 'Sin lead'} ·{' '}
                      {formatRelative(e.createdAt)}
                    </span>
                  </span>
                  <PriorityBadge priority={e.priority} className="hidden @sm:inline-flex" />
                </MenuLink>
              </m.li>
            ))}
          </AnimatePresence>
        </ul>
      )}
    </Panel>
  )
}

type ActivityType = DashboardStats['recentActivity'][number]['type']

const ACTIVITY_META: Record<ActivityType, { icon: LucideIcon; tone: string; label: string }> = {
  lead: { icon: UserPlus, tone: 'bg-gold/20 text-gold-foreground dark:text-gold', label: 'Lead' },
  appointment: { icon: CalendarDays, tone: 'bg-success/12 text-success', label: 'Cita' },
  escalation: { icon: Siren, tone: 'bg-destructive/10 text-destructive', label: 'Escalación' },
}

function activityLink(type: ActivityType, id: string) {
  if (type === 'lead') return { to: '/leads/$id', params: { id } } as const
  if (type === 'appointment') return { to: '/appointments/$id', params: { id } } as const
  return { to: '/escalations/$id', params: { id } } as const
}

/**
 * El título de una escalación llega como "Escalación ESC-001: <reason>" con el motivo crudo
 * (p. ej. `cliente_solicita_humano`); se traduce aquí el motivo.
 */
export function activityTitle(item: DashboardStats['recentActivity'][number]): string {
  if (item.type !== 'escalation') return item.title
  const match = /^(.*?:\s*)(.+)$/s.exec(item.title)
  if (!match) return item.title
  return `${match[1]}${escalationReasonLabel(match[2])}`
}

/** Actividad reciente como línea de tiempo (leads, citas, escalaciones). */
export function ActivityTimeline({
  items,
  loading,
}: {
  items?: DashboardStats['recentActivity']
  loading: boolean
}) {
  return (
    <Panel title="Actividad reciente" description="Lo último que pasó en tu inmobiliaria">
      {loading ? (
        <RowsSkeleton rows={5} />
      ) : !items?.length ? (
        <PanelEmpty
          icon={<Inbox />}
          text="Cuando el Empleado IA atienda clientes verás aquí cada movimiento."
        />
      ) : (
        <ol className="dash-timeline relative grid gap-0.5">
          <AnimatePresence initial={false}>
            {items.slice(0, 7).map((a) => {
              const meta = ACTIVITY_META[a.type]
              const Icon = meta.icon
              return (
                <m.li
                  key={`${a.type}-${a.id}`}
                  layout="position"
                  variants={listItem}
                  initial="hidden"
                  animate="visible"
                  exit="exit"
                  transition={{ layout: spring.layout }}
                >
                  <MenuLink
                    link={activityLink(a.type, a.id)}
                    label={`Acciones de ${activityTitle(a)}`}
                    className={cn(rowLink, 'relative')}
                  >
                    <span
                      className={cn(
                        'relative z-10 flex size-9 shrink-0 items-center justify-center rounded-full ring-4 ring-card',
                        meta.tone,
                      )}
                    >
                      <Icon className="size-4" aria-hidden="true" />
                    </span>
                    <span className="grid min-w-0 flex-1">
                      <span className="truncate text-sm">{activityTitle(a)}</span>
                      <span className="text-muted-foreground text-xs">
                        {meta.label} · {formatRelative(a.at)}
                      </span>
                    </span>
                  </MenuLink>
                </m.li>
              )
            })}
          </AnimatePresence>
        </ol>
      )}
    </Panel>
  )
}
