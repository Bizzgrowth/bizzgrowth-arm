import type { AppointmentItem } from '@inmobiliaria/contracts'
import { isRedacted } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { ArrowLeft, CalendarDays, Check, House, MapPin, Phone, UserRound } from 'lucide-react'
import { m } from 'motion/react'
import type { ReactNode } from 'react'
import { ContactAvatar } from '@/components/shared/contact-avatar/contact-avatar'
import { NoPhoneBadge } from '@/components/shared/no-phone-badge'
import { formatPhone } from '@/components/shared/phone-input'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { Skeleton, SkeletonText } from '@/components/ui/skeleton'
import { formatDateTime, formatRelative, formatTime } from '@/features/properties/format'
import { isApiError } from '@/lib/api-client'
import { cn, initials } from '@/lib/utils'
import { slideUp, staggerContainer } from '@/motion/presets'
import { SkeletonSwap } from '@/motion/skeleton-swap'
import { formatLongDay, zonedParts } from '../datetime'
import { appointmentDetailQuery } from '../queries'
import { AppointmentActions } from './appointment-actions'
import { AppointmentReminders } from './appointment-reminders'
import { AppointmentStatusBadge } from './appointment-status-badge'
import { PropertyUnavailableNotice } from './property-unavailable-notice'

const route = getRouteApi('/_app/appointments/$id/')

export function AppointmentDetailPage() {
  const { id } = route.useParams()
  const query = useQuery(appointmentDetailQuery(id))

  if (query.isError && !query.data) {
    const missing = isApiError(query.error) && query.error.isNotFound
    return (
      <EmptyState
        icon={CalendarDays}
        title={missing ? 'Esta cita no existe' : 'No pudimos cargar la cita'}
        description={
          missing ? 'Puede que se haya eliminado o pertenezca a otra cuenta.' : query.error.message
        }
        actions={
          <Button asChild variant="outline">
            <Link to="/appointments">
              <ArrowLeft />
              Volver a citas
            </Link>
          </Button>
        }
      />
    )
  }

  return (
    <SkeletonSwap loading={query.isPending} skeleton={<DetailSkeleton />}>
      {query.data && <Detail appointment={query.data} />}
    </SkeletonSwap>
  )
}

function Detail({ appointment: a }: { appointment: AppointmentItem }) {
  const day = zonedParts(a.scheduledAt).date
  const end = new Date(Date.parse(a.scheduledAt) + a.durationMinutes * 60_000).toISOString()
  const leadName = a.lead.name ?? formatPhone(a.lead.phone)

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <PageHeader
        eyebrow={<AppointmentStatusBadge status={a.status} long />}
        title={`Visita de ${leadName}`}
        description={`${formatLongDay(day)} · ${formatTime(a.scheduledAt)} – ${formatTime(end)} (${formatRelative(a.scheduledAt)})`}
      />
      <AppointmentActions appointment={a} />
      <PropertyUnavailableNotice appointment={a} />

      {a.status === 'pending_approval' && (
        <m.div
          variants={slideUp}
          initial="hidden"
          animate="visible"
          role="status"
          className="flex gap-3 rounded-2xl border border-gold/40 bg-gold/10 p-4 text-sm"
        >
          <CalendarDays
            className="mt-0.5 size-5 shrink-0 text-gold-foreground dark:text-gold"
            aria-hidden="true"
          />
          <div className="grid gap-1">
            <p className="font-semibold">Esperando la aprobación del propietario</p>
            <p className="text-muted-foreground">
              {a.ownerNotifiedAt
                ? `Le avisamos por WhatsApp ${formatRelative(a.ownerNotifiedAt)}. `
                : 'Aún no se ha notificado al propietario. '}
              Cuando responda, la cita pasará a «Agendada». Si te contestó por otro medio, registra
              su decisión aquí.
            </p>
          </div>
        </m.div>
      )}

      <m.div
        variants={staggerContainer(0.06)}
        initial="hidden"
        animate="visible"
        className="grid gap-6 lg:grid-cols-[1.4fr_1fr]"
      >
        <m.div variants={slideUp} className="grid content-start gap-6">
          <Card className="overflow-hidden py-0">
            {a.property ? (
              <Link
                to="/properties/$id"
                params={{ id: a.property.id }}
                className="group grid gap-0 sm:grid-cols-[12rem_1fr]"
              >
                <div className="aspect-[16/9] overflow-hidden bg-muted sm:aspect-auto sm:h-full">
                  {a.property.coverImage ? (
                    <img
                      src={a.property.coverImage}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      className="size-full object-cover transition-transform duration-500 ease-(--ease-out-expo) group-hover:scale-105"
                    />
                  ) : (
                    <span className="flex size-full min-h-28 items-center justify-center text-muted-foreground">
                      <House className="size-8" aria-hidden="true" />
                    </span>
                  )}
                </div>
                <div className="grid content-center gap-1.5 p-5">
                  <p className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
                    Propiedad {a.property.propertyCode && `· ${a.property.propertyCode}`}
                  </p>
                  <p className="font-display font-semibold text-lg leading-snug group-hover:text-primary">
                    {a.property.title}
                  </p>
                  {a.property.address && (
                    <p className="flex items-center gap-1.5 text-muted-foreground text-sm">
                      <MapPin className="size-4" aria-hidden="true" />
                      {a.property.address}
                    </p>
                  )}
                </div>
              </Link>
            ) : (
              <div className="flex items-center gap-3 p-5 text-muted-foreground text-sm">
                <House className="size-5" aria-hidden="true" />
                Esta cita no tiene una propiedad asociada.
              </div>
            )}
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Notas</CardTitle>
            </CardHeader>
            <CardContent>
              {a.notes ? (
                <p className="whitespace-pre-line text-sm leading-relaxed">{a.notes}</p>
              ) : (
                <p className="text-muted-foreground text-sm">Sin notas para esta visita.</p>
              )}
            </CardContent>
          </Card>
        </m.div>

        <m.div variants={slideUp} className="grid content-start gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Cliente</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3">
              <Link
                to="/leads/$id"
                params={{ id: a.lead.id }}
                className="flex items-center gap-3 rounded-xl p-2 -m-2 transition-colors hover:bg-accent"
              >
                <ContactAvatar contact={{ ...a.lead, channelHandle: null }} />
                <span className="grid">
                  <span className="font-medium">{leadName}</span>
                  <span className="text-muted-foreground text-xs">Ver ficha del lead</span>
                </span>
              </Link>
              {!a.lead.phone ? (
                <span className="grid justify-items-start gap-1">
                  <NoPhoneBadge />
                  <span className="text-muted-foreground text-xs">
                    Escríbele desde el chat: WhatsApp no comparte su número.
                  </span>
                </span>
              ) : isRedacted(a.lead.phone) ? (
                <span className="inline-flex items-center gap-2 text-sm">
                  <Phone className="size-4 text-muted-foreground" aria-hidden="true" />
                  {formatPhone(a.lead.phone)}
                </span>
              ) : (
                <a
                  href={`tel:${a.lead.phone}`}
                  className="inline-flex items-center gap-2 text-sm hover:text-primary"
                >
                  <Phone className="size-4 text-muted-foreground" aria-hidden="true" />
                  {formatPhone(a.lead.phone)}
                </a>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Detalles</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-3 text-sm">
                <Row label="Asesor">
                  {a.assignedUser ? (
                    <span className="inline-flex items-center gap-2">
                      <Avatar className="size-6">
                        {a.assignedUser.avatarUrl && (
                          <AvatarImage src={a.assignedUser.avatarUrl} alt="" />
                        )}
                        <AvatarFallback className="text-[0.625rem]">
                          {initials(a.assignedUser.fullName)}
                        </AvatarFallback>
                      </Avatar>
                      {a.assignedUser.fullName}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                      <UserRound className="size-4" aria-hidden="true" />
                      Sin asignar
                    </span>
                  )}
                </Row>
                <Row label="Fecha">{formatDateTime(a.scheduledAt)}</Row>
                <Row label="Duración">{a.durationMinutes} minutos</Row>
                <Row label="Propietario notificado">
                  {a.ownerNotifiedAt ? formatDateTime(a.ownerNotifiedAt) : <Flag on={false} />}
                </Row>
                <Row label="Creada">{formatDateTime(a.createdAt)}</Row>
              </dl>
            </CardContent>
          </Card>

          <AppointmentReminders appointmentId={a.id} />
        </m.div>
      </m.div>
    </div>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium">{children}</dd>
    </div>
  )
}

function Flag({ on }: { on: boolean }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1',
        on ? 'text-success' : 'text-muted-foreground',
      )}
    >
      {on && <Check className="size-4" aria-hidden="true" />}
      {on ? 'Enviado' : 'Pendiente'}
    </span>
  )
}

function DetailSkeleton() {
  return (
    <div className="grid gap-6" aria-hidden="true">
      <div className="grid gap-2">
        <Skeleton className="h-5 w-40 rounded-full" />
        <Skeleton className="h-8 w-72" />
        <Skeleton className="h-4 w-80" />
      </div>
      <div className="flex gap-2">
        <Skeleton className="h-10 w-28" />
        <Skeleton className="h-10 w-36" />
        <Skeleton className="h-10 w-24" />
      </div>
      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <div className="grid content-start gap-6">
          <Skeleton className="h-40 w-full rounded-2xl" />
          <div className="rounded-2xl border p-5">
            <SkeletonText lines={3} />
          </div>
        </div>
        <div className="grid content-start gap-6">
          <Skeleton className="h-36 w-full rounded-2xl" />
          <Skeleton className="h-64 w-full rounded-2xl" />
        </div>
      </div>
    </div>
  )
}
