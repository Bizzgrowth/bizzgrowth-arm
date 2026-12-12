import type { InboxItem, LeadStatus } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  ArrowUpRight,
  CalendarDays,
  Home,
  Hourglass,
  MapPin,
  MessageSquareText,
  Wallet,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { ContactAvatar } from '@/components/shared/contact-avatar/contact-avatar'
import { formatPhone } from '@/components/shared/formatters'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { OPERATION_LABEL, STATUS_DOT, STATUS_LABEL } from '@/features/leads/labels'
import { leadDetailQuery } from '@/features/leads/queries'
import { formatCOPShort } from '@/features/properties/format'
import { cn } from '@/lib/utils'
import { leadLabel } from '../labels'

/*
 * Ficha breve del cliente (3.ª columna en ≥ 1280 px; panel lateral u hoja inferior en pantallas
 * menores): estado, contacto (redactado por la API según el rol), lo que busca y enlace a la
 * ficha completa del lead.
 */

function Fact({
  icon: Icon,
  label,
  children,
}: {
  icon: typeof Home
  label: string
  children: ReactNode
}) {
  return (
    <div className="grid gap-0.5">
      <dt className="flex items-center gap-2 text-muted-foreground text-xs">
        <Icon className="size-3.5 shrink-0" aria-hidden="true" />
        {label}
      </dt>
      <dd className="break-words pl-5.5 text-sm">{children}</dd>
    </div>
  )
}

export function InboxLeadPanel({
  item,
  className,
  hideHeader = false,
}: {
  item: InboxItem
  className?: string
  /** Dentro del perfil del contacto (la cabecera ya muestra foto, nombre y número). */
  hideHeader?: boolean
}) {
  const lead = useQuery(leadDetailQuery(item.lead.id))
  const d = lead.data
  const prefs = d?.preferences
  const budget =
    prefs?.budget_max !== undefined
      ? `${prefs.budget_min !== undefined ? `${formatCOPShort(prefs.budget_min)} – ` : 'Hasta '}${formatCOPShort(prefs.budget_max)}`
      : null
  const looking = [
    prefs?.operation_type ? OPERATION_LABEL[prefs.operation_type] : null,
    prefs?.bedrooms_min ? `${prefs.bedrooms_min}+ hab.` : null,
  ]
    .filter(Boolean)
    .join(' · ')
  const zones = [...(prefs?.zones ?? []), prefs?.city].filter(Boolean).join(', ')

  return (
    <div className={cn('grid content-start gap-5 p-5', className)}>
      <div className={cn('flex items-center gap-3', hideHeader && 'hidden')}>
        <ContactAvatar contact={item.lead} size="lg" />
        <div className="grid min-w-0">
          <p className="truncate font-display font-semibold">{leadLabel(item)}</p>
          <p className="truncate text-muted-foreground text-sm">
            {item.lead.phone ? formatPhone(item.lead.phone) : (item.lead.channelHandle ?? '—')}
          </p>
        </div>
      </div>
      {lead.isPending ? (
        <div className="grid gap-3" aria-hidden="true">
          <Skeleton className="h-5 w-24 rounded-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : d ? (
        <>
          {d.isContact ? (
            // El equipo escribió primero y la persona aún no responde: todavía no es lead.
            <p className="flex items-start gap-2 text-muted-foreground text-sm">
              <Hourglass className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>
                Aún no es lead: el equipo le escribió primero. Se registra como lead cuando
                responda.
              </span>
            </p>
          ) : (
            <span className="inline-flex w-fit items-center gap-2 rounded-full border bg-card px-2.5 py-1 font-medium text-xs">
              <span
                className={cn('size-2 rounded-full', STATUS_DOT[d.status as LeadStatus])}
                aria-hidden="true"
              />
              {STATUS_LABEL[d.status as LeadStatus]}
              {d.assignedUser && (
                <span className="text-muted-foreground">· {d.assignedUser.fullName}</span>
              )}
            </span>
          )}
          <dl className="grid gap-3.5">
            {looking && (
              <Fact icon={Home} label="Busca">
                {looking}
              </Fact>
            )}
            {budget && (
              <Fact icon={Wallet} label="Presupuesto">
                {budget}
              </Fact>
            )}
            {zones && (
              <Fact icon={MapPin} label="Zonas">
                {zones}
              </Fact>
            )}
            <Fact icon={CalendarDays} label="Citas">
              {d.counts.appointments === 0
                ? 'Sin citas'
                : `${d.counts.appointments} ${d.counts.appointments === 1 ? 'cita' : 'citas'}`}
            </Fact>
            {d.conversationSummary && (
              <Fact icon={MessageSquareText} label="Resumen del Empleado IA">
                <span className="line-clamp-6 text-muted-foreground">{d.conversationSummary}</span>
              </Fact>
            )}
          </dl>
        </>
      ) : (
        <p className="text-muted-foreground text-sm">No se pudo cargar la ficha del cliente.</p>
      )}
      <Button asChild variant="outline" className="justify-self-start">
        <Link to="/leads/$id" params={{ id: item.lead.id }}>
          Abrir ficha completa <ArrowUpRight />
        </Link>
      </Button>
    </div>
  )
}
