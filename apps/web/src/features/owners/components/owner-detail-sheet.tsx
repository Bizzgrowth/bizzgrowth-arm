import type { OwnerDetail, PropertyStatus } from '@inmobiliaria/contracts'
import { isRedacted } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  CalendarClock,
  House,
  Mail,
  MessageCircle,
  Pencil,
  Phone,
  ShieldCheck,
  Trash2,
} from 'lucide-react'
import { m } from 'motion/react'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { formatPhone } from '@/components/shared/phone-input'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { Skeleton, SkeletonText } from '@/components/ui/skeleton'
import { usePermissions } from '@/features/auth/use-permissions'
import { formatCOP, formatDate } from '@/features/properties/format'
import { OPERATION_LABELS, PROPERTY_STATUS_LABELS } from '@/lib/labels'
import { initials } from '@/lib/utils'
import { staggerContainer, staggerItem } from '@/motion/presets'
import { DAY_NAMES, DISPLAY_DAYS, formatHour } from '../availability'
import { useDeleteOwner, useReplaceAvailability } from '../mutations'
import { ownerDetailQuery } from '../queries'
import { AvailabilityEditor } from './availability-editor'
import { CONTACT_PREFERENCE_META, CONTACT_PREFERENCE_ORDER } from './contact-preference'

const STATUS_VARIANT: Record<
  PropertyStatus,
  'success' | 'warning' | 'secondary' | 'gold' | 'soft'
> = {
  active: 'success',
  reserved: 'warning',
  inactive: 'secondary',
  sold: 'gold',
  rented: 'soft',
}

const waLink = (phone: string) => `https://wa.me/${phone.replace(/\D/g, '')}`

/** Panel lateral con la ficha del propietario (`?owner=<id>`). */
export function OwnerDetailSheet({
  ownerId,
  onClose,
  onEdit,
}: {
  ownerId: string | undefined
  onClose: () => void
  onEdit: (owner: OwnerDetail) => void
}) {
  // Conserva el último id mientras el panel anima su salida.
  const lastId = useRef(ownerId)
  if (ownerId) lastId.current = ownerId
  const id = ownerId ?? lastId.current

  return (
    <Sheet open={!!ownerId} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="w-full gap-0 sm:max-w-lg">
        {id ? (
          <OwnerDetailBody id={id} onClose={onClose} onEdit={onEdit} />
        ) : (
          <SheetTitle className="sr-only">Propietario</SheetTitle>
        )}
      </SheetContent>
    </Sheet>
  )
}

function OwnerDetailBody({
  id,
  onClose,
  onEdit,
}: {
  id: string
  onClose: () => void
  onEdit: (owner: OwnerDetail) => void
}) {
  const { data: owner, isPending, isError, error, refetch } = useQuery(ownerDetailQuery(id))
  const { can } = usePermissions()
  const canWrite = can('owners:write')
  const [editingAvailability, setEditingAvailability] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const remove = useDeleteOwner()
  const replace = useReplaceAvailability(id)

  // biome-ignore lint/correctness/useExhaustiveDependencies: se reinicia al cambiar de propietario
  useEffect(() => setEditingAvailability(false), [id])

  if (isPending) {
    return (
      <div className="grid gap-6 p-5" aria-busy="true">
        <SheetTitle className="sr-only">Cargando propietario</SheetTitle>
        <SheetDescription className="sr-only">Cargando ficha</SheetDescription>
        <div className="flex items-center gap-3 pr-10">
          <Skeleton className="size-12 rounded-full" />
          <div className="grid flex-1 gap-2">
            <Skeleton className="h-5 w-2/3" />
            <Skeleton className="h-3.5 w-1/3" />
          </div>
        </div>
        <SkeletonText lines={4} />
        <Skeleton className="h-32 w-full rounded-xl" />
        <SkeletonText lines={3} />
      </div>
    )
  }

  if (isError) {
    return (
      <div className="grid gap-3 p-5">
        <SheetTitle>No se pudo cargar el propietario</SheetTitle>
        <SheetDescription>{error.message}</SheetDescription>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => void refetch()}>
            Reintentar
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Cerrar
          </Button>
        </div>
      </div>
    )
  }

  const byDay = new Map<number, OwnerDetail['availability']>()
  for (const s of owner.availability) {
    if (!s.isActive) continue
    byDay.set(s.dayOfWeek, [...(byDay.get(s.dayOfWeek) ?? []), s])
  }

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
        <header className="flex items-start gap-3 border-b p-5 pr-14">
          <Avatar className="size-12">
            <AvatarFallback className="text-sm">{initials(owner.name)}</AvatarFallback>
          </Avatar>
          <div className="grid min-w-0 gap-1">
            <SheetTitle className="truncate">{owner.name}</SheetTitle>
            <SheetDescription>Propietario desde {formatDate(owner.createdAt)}</SheetDescription>
            {owner.requiresVisitApproval && (
              <Badge variant="warning">
                <ShieldCheck />
                Aprueba las visitas
              </Badge>
            )}
          </div>
        </header>

        {canWrite && (
          <div className="flex flex-wrap gap-2 border-b px-5 py-3">
            <Button size="sm" variant="outline" onClick={() => onEdit(owner)}>
              <Pencil />
              Editar
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 />
              Eliminar
            </Button>
          </div>
        )}

        <m.div
          variants={staggerContainer(0.05)}
          initial="hidden"
          animate="visible"
          className="grid gap-6 p-5"
        >
          <Section title="Contacto">
            <ul className="grid gap-2">
              <ContactRow label="Principal" phone={owner.phone} />
              {owner.contactPhones.map((p) => (
                <ContactRow key={`${p.label}-${p.phone}`} label={p.label} phone={p.phone} />
              ))}
              {owner.email && (
                <li className="flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5">
                  <span className="grid min-w-0">
                    <span className="text-muted-foreground text-xs">Correo</span>
                    <span className="truncate font-medium text-sm">{owner.email}</span>
                  </span>
                  {!isRedacted(owner.email) && (
                    <Button asChild size="icon-sm" variant="ghost">
                      <a href={`mailto:${owner.email}`} aria-label={`Escribir a ${owner.email}`}>
                        <Mail />
                      </a>
                    </Button>
                  )}
                </li>
              )}
            </ul>
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <span className="text-muted-foreground text-xs">Prefiere:</span>
              {CONTACT_PREFERENCE_ORDER.filter((p) => owner.contactPreference.includes(p)).map(
                (p) => {
                  const { icon: Icon, label } = CONTACT_PREFERENCE_META[p]
                  return (
                    <Badge key={p} variant="soft">
                      <Icon />
                      {label}
                    </Badge>
                  )
                },
              )}
            </div>
          </Section>

          <Section
            title="Disponibilidad para visitas"
            action={
              canWrite &&
              !editingAvailability && (
                <Button size="sm" variant="ghost" onClick={() => setEditingAvailability(true)}>
                  <CalendarClock />
                  Editar disponibilidad
                </Button>
              )
            }
          >
            {editingAvailability ? (
              <AvailabilityEditor
                slots={owner.availability.filter((s) => s.isActive)}
                requiresVisitApproval={owner.requiresVisitApproval}
                saving={replace.isPending}
                onCancel={() => setEditingAvailability(false)}
                onSave={(input) =>
                  replace.mutate(input, { onSuccess: () => setEditingAvailability(false) })
                }
              />
            ) : byDay.size === 0 ? (
              <p className="rounded-xl border border-dashed px-3 py-4 text-center text-muted-foreground text-sm">
                Sin horarios definidos: las visitas se agendan sin restricción.
              </p>
            ) : (
              <dl className="grid gap-1.5 text-sm">
                {DISPLAY_DAYS.filter((d) => byDay.has(d)).map((d) => (
                  <div key={d} className="flex gap-3">
                    <dt className="w-24 shrink-0 text-muted-foreground">{DAY_NAMES[d]}</dt>
                    <dd className="tabular-nums">
                      {(byDay.get(d) ?? [])
                        .map((s) => `${formatHour(s.startTime)} – ${formatHour(s.endTime)}`)
                        .join(' · ')}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
            {owner.availabilityNotes && !editingAvailability && (
              <p className="mt-3 rounded-xl bg-muted/50 px-3 py-2.5 text-muted-foreground text-sm">
                {owner.availabilityNotes}
              </p>
            )}
          </Section>

          <Section title={`Propiedades (${owner.properties.length})`}>
            {owner.properties.length === 0 ? (
              <p className="rounded-xl border border-dashed px-3 py-4 text-center text-muted-foreground text-sm">
                Aún no tiene propiedades asociadas.
              </p>
            ) : (
              <ul className="grid gap-2">
                {owner.properties.map((p) => (
                  <li key={p.id}>
                    <Link
                      to="/properties/$id"
                      params={{ id: p.id }}
                      className="group flex items-center gap-3 rounded-xl border px-3 py-2.5 transition-[border-color,background-color,translate] duration-200 hover:-translate-y-px hover:border-ring/40 hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30 motion-reduce:hover:translate-y-0"
                    >
                      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                        <House className="size-4" aria-hidden="true" />
                      </span>
                      <span className="grid min-w-0 flex-1">
                        <span className="truncate font-medium text-sm">{p.title}</span>
                        <span className="truncate text-muted-foreground text-xs">
                          {p.propertyCode ?? 'Sin código'} · {OPERATION_LABELS[p.operationType]} ·{' '}
                          {formatCOP(p.price)}
                        </span>
                      </span>
                      <Badge variant={STATUS_VARIANT[p.status]}>
                        {PROPERTY_STATUS_LABELS[p.status]}
                      </Badge>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </m.div>
      </div>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        destructive
        title="¿Eliminar este propietario?"
        description={
          owner.properties.length > 0
            ? `Sus ${owner.properties.length} propiedad(es) quedarán sin propietario asignado. Esta acción no se puede deshacer.`
            : 'Esta acción no se puede deshacer.'
        }
        confirmLabel="Eliminar"
        loading={remove.isPending}
        onConfirm={() =>
          remove.mutate(owner.id, {
            onSuccess: () => {
              setConfirmDelete(false)
              onClose()
            },
          })
        }
      />
    </>
  )
}

function Section({
  title,
  action,
  children,
}: {
  title: string
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <m.section variants={staggerItem} className="grid gap-3">
      <div className="flex min-h-8 items-center justify-between gap-2">
        <h3 className="font-display font-semibold text-sm">{title}</h3>
        {action}
      </div>
      <div>{children}</div>
    </m.section>
  )
}

function ContactRow({ label, phone }: { label: string; phone: string }) {
  return (
    <li className="flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5">
      <span className="grid min-w-0">
        <span className="text-muted-foreground text-xs">{label}</span>
        <span className="truncate font-medium text-sm tabular-nums">{formatPhone(phone)}</span>
      </span>
      <span className={isRedacted(phone) ? 'hidden' : 'flex shrink-0 gap-1'}>
        <Button asChild size="icon-sm" variant="ghost">
          <a href={`tel:${phone}`} aria-label={`Llamar a ${label}`}>
            <Phone />
          </a>
        </Button>
        <Button asChild size="icon-sm" variant="ghost">
          <a
            href={waLink(phone)}
            target="_blank"
            rel="noreferrer"
            aria-label={`Escribir por WhatsApp a ${label}`}
          >
            <MessageCircle />
          </a>
        </Button>
      </span>
    </li>
  )
}
