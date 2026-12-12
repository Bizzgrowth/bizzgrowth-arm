import type { OwnerDetail, OwnerListItem } from '@inmobiliaria/contracts'
import { CalendarCheck, CalendarClock, ChevronRight, Clock, House, Mail, Phone } from 'lucide-react'
import { m } from 'motion/react'
import { memo } from 'react'
import { formatPhone } from '@/components/shared/phone-input'
import { RowActionsMenu } from '@/components/shared/row-actions-menu'
import { ActionContextMenu } from '@/components/ui/action-menu'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { cn, initials } from '@/lib/utils'
import { listItem } from '@/motion/presets'
import { useOwnerActions } from '../use-owner-actions'
import { ContactPreferenceIcons } from './contact-preference'

const propertiesLabel = (n: number) =>
  n === 0 ? 'Sin propiedades' : n === 1 ? '1 propiedad' : `${n} propiedades`

/** Cómo se agendan las visitas a sus inmuebles. */
export function VisitApprovalBadge({ required }: { required: boolean }) {
  return required ? (
    <Badge
      variant="warning"
      title="Cada visita queda pendiente hasta que el propietario la confirme"
    >
      <CalendarClock />
      Aprueba cada visita
    </Badge>
  ) : (
    <Badge variant="secondary" title="Las visitas se agendan directamente, sin pedirle permiso">
      <CalendarCheck />
      Visitas libres
    </Badge>
  )
}

/** Tarjeta de propietario (vista de cuadrícula). Abre su ficha al hacer clic. */
/** Memoizada: solo se vuelve a pintar si cambian sus datos. */
export const OwnerCard = memo(function OwnerCard({
  owner: o,
  onOpen,
  onEdit,
  index = 0,
}: {
  owner: OwnerListItem
  onOpen: (id: string) => void
  onEdit: (owner: OwnerDetail) => void
  index?: number
}) {
  const extra = o.contactPhones.length
  const { entries, dialog } = useOwnerActions(o, { onOpen, onEdit })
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
          aria-label={o.name}
          className={cn(
            'group relative flex flex-col gap-3 rounded-2xl border bg-card p-4 shadow-sm',
            'transition-[translate,box-shadow,border-color] duration-300 ease-(--ease-out-expo)',
            'focus-within:border-ring/40 hover:-translate-y-1 hover:border-ring/30 hover:shadow-lg motion-reduce:hover:translate-y-0',
          )}
        >
          <div className="flex items-start gap-3">
            <Avatar className="size-10 shrink-0 transition-transform duration-300 ease-(--ease-spring) group-hover:scale-105">
              <AvatarFallback>{initials(o.name)}</AvatarFallback>
            </Avatar>
            <div className="grid min-w-0 flex-1 gap-0.5">
              <h2 className="truncate font-semibold text-sm leading-snug">
                <button
                  type="button"
                  onClick={() => onOpen(o.id)}
                  className="text-left outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-[3px] focus-visible:after:ring-ring/40"
                  aria-label={`Ver ficha de ${o.name}`}
                >
                  {o.name}
                </button>
              </h2>
              <p className="flex items-center gap-1.5 text-muted-foreground text-xs">
                <House className="size-3.5 shrink-0" aria-hidden="true" />
                {propertiesLabel(o.propertyCount)}
              </p>
            </div>
            <ContactPreferenceIcons value={o.contactPreference} />
            <RowActionsMenu
              entries={entries}
              label={`Acciones de ${o.name}`}
              className="-mt-1.5 -mr-1.5"
            />
          </div>

          <dl className="grid gap-1.5 text-sm">
            <div className="flex min-w-0 items-center gap-2">
              <dt className="sr-only">Teléfono</dt>
              <Phone className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <dd className="truncate tabular-nums">
                {formatPhone(o.phone)}
                {extra > 0 && (
                  <span className="ml-1.5 text-muted-foreground text-xs">
                    +{extra} {extra === 1 ? 'teléfono' : 'teléfonos'}
                  </span>
                )}
              </dd>
            </div>
            <div className="flex min-w-0 items-center gap-2">
              <dt className="sr-only">Correo</dt>
              <Mail className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <dd className={cn('truncate', !o.email && 'text-muted-foreground italic')}>
                {o.email ?? 'Sin correo'}
              </dd>
            </div>
            <div className="flex min-w-0 items-center gap-2">
              <dt className="sr-only">Horarios de visita</dt>
              <Clock className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <dd
                className={cn('truncate', !o.availabilityNotes && 'text-muted-foreground italic')}
                title={o.availabilityNotes ?? undefined}
              >
                {o.availabilityNotes ?? 'Horarios en su ficha'}
              </dd>
            </div>
          </dl>

          <div className="mt-auto flex items-center gap-2 border-t pt-3">
            <VisitApprovalBadge required={o.requiresVisitApproval} />
            <span className="ml-auto inline-flex items-center gap-0.5 font-medium text-primary text-xs">
              Ver ficha
              <ChevronRight
                className="size-3.5 transition-transform duration-200 group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </span>
          </div>
        </m.article>
      </ActionContextMenu>
      {dialog}
    </>
  )
})

export function OwnerCardSkeleton() {
  return (
    <div
      className="flex h-[13.25rem] flex-col gap-3 rounded-2xl border bg-card p-4 shadow-sm"
      aria-hidden="true"
    >
      <div className="flex items-start gap-3">
        <Skeleton className="size-10 rounded-full" />
        <div className="grid flex-1 gap-1.5">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-3 w-1/3" />
        </div>
      </div>
      <Skeleton className="h-3.5 w-1/2" />
      <Skeleton className="h-3.5 w-2/3" />
      <Skeleton className="h-3.5 w-1/2" />
      <div className="mt-auto flex border-t pt-3">
        <Skeleton className="h-5 w-32 rounded-full" />
      </div>
    </div>
  )
}

/** Lista de propietarios con encabezados (vista de lista). Cada fila abre la ficha. */
export function OwnerTable({
  owners,
  onOpen,
  onEdit,
}: {
  owners: OwnerListItem[]
  onOpen: (id: string) => void
  onEdit: (owner: OwnerDetail) => void
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Propietario</TableHead>
          <TableHead className="hidden md:table-cell">Contacto</TableHead>
          <TableHead>Propiedades</TableHead>
          <TableHead className="hidden sm:table-cell">Visitas</TableHead>
          <TableHead className="hidden lg:table-cell">Prefiere</TableHead>
          <TableHead className="w-10">
            <span className="sr-only">Acciones</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {owners.map((o) => (
          <OwnerTableRow key={o.id} owner={o} onOpen={onOpen} onEdit={onEdit} />
        ))}
      </TableBody>
    </Table>
  )
}

function OwnerTableRow({
  owner: o,
  onOpen,
  onEdit,
}: {
  owner: OwnerListItem
  onOpen: (id: string) => void
  onEdit: (owner: OwnerDetail) => void
}) {
  const extra = o.contactPhones.length
  const { entries, dialog } = useOwnerActions(o, { onOpen, onEdit })
  return (
    <>
      <ActionContextMenu entries={entries}>
        <TableRow className="group relative">
          <TableCell>
            <div className="flex min-w-0 items-center gap-3">
              <Avatar className="size-9 shrink-0">
                <AvatarFallback className="text-xs">{initials(o.name)}</AvatarFallback>
              </Avatar>
              <div className="grid min-w-0 gap-0.5">
                <button
                  type="button"
                  onClick={() => onOpen(o.id)}
                  className="truncate text-left font-medium outline-none after:absolute after:inset-0 focus-visible:after:ring-[3px] focus-visible:after:ring-ring/40"
                  aria-label={`Ver ficha de ${o.name}`}
                >
                  {o.name}
                </button>
                <span className="truncate text-muted-foreground text-xs tabular-nums md:hidden">
                  {formatPhone(o.phone)}
                </span>
              </div>
            </div>
          </TableCell>
          <TableCell className="hidden md:table-cell">
            <div className="grid gap-0.5 text-sm">
              <span className="tabular-nums">
                {formatPhone(o.phone)}
                {extra > 0 && (
                  <span className="ml-1.5 text-muted-foreground text-xs">+{extra} tel.</span>
                )}
              </span>
              {o.email && (
                <span className="max-w-64 truncate text-muted-foreground text-xs">{o.email}</span>
              )}
            </div>
          </TableCell>
          <TableCell>
            <span className="inline-flex items-center gap-1.5 text-sm tabular-nums">
              <House className="size-4 text-muted-foreground" aria-hidden="true" />
              {o.propertyCount}
              <span className="sr-only"> propiedades</span>
            </span>
          </TableCell>
          <TableCell className="hidden sm:table-cell">
            <VisitApprovalBadge required={o.requiresVisitApproval} />
          </TableCell>
          <TableCell className="hidden lg:table-cell">
            <ContactPreferenceIcons value={o.contactPreference} />
          </TableCell>
          <TableCell className="pl-0">
            <RowActionsMenu entries={entries} label={`Acciones de ${o.name}`} />
          </TableCell>
        </TableRow>
      </ActionContextMenu>
      {dialog}
    </>
  )
}

export function OwnerTableSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="divide-y" aria-hidden="true">
      <div className="h-10" />
      {Array.from({ length: rows }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: placeholders estáticos
        <div key={i} className="flex h-[3.75rem] items-center gap-4 px-3">
          <Skeleton className="size-9 rounded-full" />
          <Skeleton className="h-4 w-40" />
          <Skeleton className="hidden h-4 w-36 md:block" />
          <Skeleton className="h-4 w-8" />
          <Skeleton className="hidden h-5 w-28 rounded-full sm:block" />
        </div>
      ))}
    </div>
  )
}
