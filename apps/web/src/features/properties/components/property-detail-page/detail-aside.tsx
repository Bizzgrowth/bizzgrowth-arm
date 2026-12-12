import type { PropertyDetail } from '@inmobiliaria/contracts'
import { isRedacted } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { CalendarDays, CheckCircle2, Eye, MessageCircle, Phone, Users } from 'lucide-react'
import { m } from 'motion/react'
import { formatPhone } from '@/components/shared/phone-input'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { PropertyVisitScheduleCard } from '@/features/agenda/components/property-visit-schedule-card'
import { usePermissions } from '@/features/auth/use-permissions'
import { PropertySyncCard } from '@/features/external-sync/components/property-sync-card'
import { initials } from '@/lib/utils'
import { staggerItem } from '@/motion/presets'
import { propertyCompleteness } from '../../completeness'
import { formatDate, formatRelative } from '../../format'
import { propertyStatsQuery } from '../../queries'
import { CompletenessRing } from '../property-bits'

/** Columna lateral de la ficha: estadísticas, completitud, contactos y fechas. */
export function DetailAside({ property: p }: { property: PropertyDetail }) {
  const completeness = propertyCompleteness(p)
  // Estado en Wasi/Notion solo para quien administra las integraciones.
  const { can } = usePermissions()
  return (
    <aside className="grid content-start gap-6" aria-label="Resumen">
      <m.div variants={staggerItem}>
        <StatsCard id={p.id} />
      </m.div>
      <m.div variants={staggerItem}>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center justify-between">
              Ficha
              <CompletenessRing result={completeness} size={34} />
            </CardTitle>
          </CardHeader>
          <CardContent className="text-sm">
            {completeness.complete ? (
              <p className="flex items-center gap-2 text-success">
                <CheckCircle2 className="size-4" aria-hidden="true" />
                Lista para publicar
              </p>
            ) : (
              <>
                <p className="mb-2 text-muted-foreground">Para publicarla falta:</p>
                <ul className="grid gap-1.5">
                  {completeness.missing.map((item) => (
                    <li key={item} className="flex items-center gap-2">
                      <span className="size-1.5 rounded-full bg-warning" aria-hidden="true" />
                      {item}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </CardContent>
        </Card>
      </m.div>
      {/* Días y horas en que se puede visitar (por defecto, el horario del equipo). */}
      <m.div variants={staggerItem}>
        <PropertyVisitScheduleCard property={p} />
      </m.div>
      {can('integrations:manage') && (
        <m.div variants={staggerItem}>
          <PropertySyncCard propertyId={p.id} />
        </m.div>
      )}
      <m.div variants={staggerItem}>
        <Card>
          <CardHeader>
            <CardTitle>Contactos</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4">
            <ContactRow
              kind="Propietario"
              name={p.owner?.name}
              phone={p.owner?.phone}
              empty="Sin propietario asignado"
              href={p.owner ? { to: '/owners', search: { owner: p.owner.id } } : undefined}
            />
            <ContactRow
              kind="Asesor de visitas"
              name={p.contactForVisitsUser?.fullName}
              phone={p.contactForVisitsUser?.phone ?? null}
              avatarUrl={p.contactForVisitsUser?.avatarUrl}
              empty="Sin asesor asignado"
            />
          </CardContent>
        </Card>
      </m.div>
      <m.p variants={staggerItem} className="px-1 text-muted-foreground text-xs">
        Creada el {formatDate(p.createdAt)} · actualizada {formatRelative(p.updatedAt)}
      </m.p>
    </aside>
  )
}

function ContactRow({
  kind,
  name,
  phone,
  avatarUrl,
  empty,
  href,
}: {
  kind: string
  name: string | undefined
  phone: string | null | undefined
  /** Foto del asesor (los propietarios no tienen). */
  avatarUrl?: string | null
  empty: string
  href?: { to: '/owners'; search: { owner: string } }
}) {
  if (!name) {
    return (
      <div className="grid gap-0.5">
        <span className="text-muted-foreground text-xs">{kind}</span>
        <span className="text-muted-foreground text-sm italic">{empty}</span>
      </div>
    )
  }
  // Contacto enmascarado por la API para este rol → sin acciones de llamada/WhatsApp.
  const digits = isRedacted(phone) ? null : phone?.replace(/\D/g, '')
  return (
    <div className="flex items-center gap-3">
      <Avatar>
        {avatarUrl && <AvatarImage src={avatarUrl} alt="" />}
        <AvatarFallback>{initials(name)}</AvatarFallback>
      </Avatar>
      <div className="grid min-w-0 flex-1">
        <span className="text-muted-foreground text-xs">{kind}</span>
        {href ? (
          <Link
            {...href}
            className="truncate font-medium text-sm hover:text-primary hover:underline"
          >
            {name}
          </Link>
        ) : (
          <span className="truncate font-medium text-sm">{name}</span>
        )}
        {phone && (
          <span className="text-muted-foreground text-xs tabular-nums">{formatPhone(phone)}</span>
        )}
      </div>
      {digits && (
        <div className="flex gap-1">
          <Button variant="ghost" size="icon-sm" asChild>
            <a href={`tel:+${digits}`} aria-label={`Llamar a ${name}`}>
              <Phone />
            </a>
          </Button>
          <Button variant="ghost" size="icon-sm" asChild>
            <a
              href={`https://wa.me/${digits}`}
              target="_blank"
              rel="noreferrer"
              aria-label={`WhatsApp a ${name}`}
            >
              <MessageCircle />
            </a>
          </Button>
        </div>
      )}
    </div>
  )
}

function StatsCard({ id }: { id: string }) {
  const { data } = useQuery(propertyStatsQuery(id))
  const items = [
    {
      icon: Eye,
      label: 'Visitas en el portal',
      value: data?.viewCount,
      hint: data?.lastViewedAt
        ? `Última ${formatRelative(data.lastViewedAt)}`
        : data?.viewCount
          ? 'Sin fecha de la última visita'
          : 'Sin visitas aún',
    },
    {
      icon: Users,
      label: 'Leads interesados',
      value: data?.distinctLeads,
      hint: 'Se la mostró el Empleado IA o pidieron información',
    },
    {
      icon: CalendarDays,
      label: 'Citas',
      value: data?.appointments.total,
      hint: data ? `${data.appointments.upcoming} próximas` : '',
    },
  ]
  return (
    <Card className="gap-0 py-0">
      <ul className="divide-y">
        {items.map(({ icon: Icon, label, value, hint }) => (
          <li key={label} className="flex items-center gap-3 px-5 py-4">
            <span className="flex size-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Icon className="size-4" aria-hidden="true" />
            </span>
            <div className="grid flex-1">
              <span className="text-muted-foreground text-xs">{label}</span>
              <span className="text-muted-foreground text-xs">{hint}</span>
            </div>
            {value === undefined ? (
              <Skeleton className="h-7 w-10" />
            ) : (
              <m.span
                key={value}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                className="font-bold font-display text-2xl tabular-nums"
              >
                {value}
              </m.span>
            )}
          </li>
        ))}
      </ul>
    </Card>
  )
}
