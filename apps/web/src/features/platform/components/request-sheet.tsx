import type { PartnerRequestDetail, PlatformRequestStatus } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import {
  Building2,
  CalendarClock,
  CheckCircle2,
  Globe,
  Hash,
  Mail,
  MapPin,
  MessageSquareText,
  Phone,
  PhoneCall,
  RotateCcw,
  ShieldCheck,
  UserRound,
  XCircle,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { formatDateTime, formatPhone, formatRelative } from '@/components/shared/formatters'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/lib/toast'
import { requestDetailQuery, useUpdateRequest } from '../api'
import { PROPERTY_RANGE_LABELS, REQUEST_STATUS_BADGE, REQUEST_STATUS_LABELS } from '../labels'
import { ApproveDialog } from './approve-dialog'
import { DetailRow, SheetSection, SheetSkeleton } from './parts'

/** Panel lateral con el detalle de una solicitud, su estado y las notas internas. */
export function RequestSheet({
  id,
  onClose,
  onOpenTenant,
}: {
  id: string | undefined
  onClose: () => void
  onOpenTenant: (tenantId: string) => void
}) {
  const detail = useQuery({ ...requestDetailQuery(id ?? ''), enabled: !!id })
  return (
    <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-lg">
        {detail.data ? (
          <RequestDetail request={detail.data} onOpenTenant={onOpenTenant} />
        ) : detail.isError ? (
          <SheetHeader>
            <SheetTitle>Solicitud no disponible</SheetTitle>
            <SheetDescription>{detail.error.message}</SheetDescription>
          </SheetHeader>
        ) : (
          <>
            <SheetHeader className="sr-only">
              <SheetTitle>Cargando solicitud</SheetTitle>
              <SheetDescription>Cargando el detalle de la solicitud</SheetDescription>
            </SheetHeader>
            <SheetSkeleton />
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}

function RequestDetail({
  request: r,
  onOpenTenant,
}: {
  request: PartnerRequestDetail
  onOpenTenant: (tenantId: string) => void
}) {
  const update = useUpdateRequest(r.id)
  const [notes, setNotes] = useState(r.notes ?? '')
  const [approveOpen, setApproveOpen] = useState(false)
  useEffect(() => setNotes(r.notes ?? ''), [r.notes])
  const notesDirty = notes.trim() !== (r.notes ?? '').trim()
  const approved = r.status === 'approved'

  const setStatus = (status: Exclude<PlatformRequestStatus, 'approved'>) =>
    update.mutate(
      { status },
      {
        onSuccess: () =>
          toast.success(`Solicitud marcada como ${REQUEST_STATUS_LABELS[status].toLowerCase()}`),
        onError: (e) => toast.error(e.message),
      },
    )

  return (
    <>
      <SheetHeader className="gap-2 border-b">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={REQUEST_STATUS_BADGE[r.status]}>{REQUEST_STATUS_LABELS[r.status]}</Badge>
          <span className="text-muted-foreground text-xs">
            Recibida {formatRelative(r.createdAt)}
          </span>
        </div>
        <SheetTitle className="break-words text-xl">{r.companyName}</SheetTitle>
        <SheetDescription>
          {r.contactName}
          {r.contactRole ? ` · ${r.contactRole}` : ''}
        </SheetDescription>
      </SheetHeader>

      <div className="grid gap-6 p-5">
        {approved && r.tenant && (
          <div className="flex flex-col gap-3 rounded-xl border border-success/30 bg-success/8 p-4 sm:flex-row sm:items-center">
            <CheckCircle2 className="size-5 shrink-0 text-success" aria-hidden="true" />
            <div className="grid min-w-0 flex-1 gap-0.5">
              <span className="font-medium text-sm">Inmobiliaria creada</span>
              <span className="truncate text-muted-foreground text-xs">
                {r.tenant.name} · /{r.tenant.slug}
              </span>
            </div>
            <Button size="sm" variant="outline" onClick={() => onOpenTenant(r.tenant?.id ?? '')}>
              <Building2 />
              Ver inmobiliaria
            </Button>
          </div>
        )}

        <SheetSection title="Contacto">
          <div className="grid gap-3.5">
            <DetailRow icon={Mail} label="Correo">
              <a
                className="text-primary underline-offset-4 hover:underline"
                href={`mailto:${r.email}`}
              >
                {r.email}
              </a>
            </DetailRow>
            <DetailRow icon={Phone} label="Teléfono">
              <a
                className="text-primary underline-offset-4 hover:underline"
                href={`tel:${r.phone}`}
              >
                {formatPhone(r.phone)}
              </a>
            </DetailRow>
            {r.contactRole && (
              <DetailRow icon={UserRound} label="Cargo">
                {r.contactRole}
              </DetailRow>
            )}
          </div>
        </SheetSection>

        <SheetSection title="Inmobiliaria">
          <div className="grid gap-3.5">
            <DetailRow icon={MapPin} label="Ciudades">
              {r.cities}
            </DetailRow>
            <DetailRow icon={Building2} label="Inventario aproximado">
              {PROPERTY_RANGE_LABELS[r.propertyRange] ?? r.propertyRange}
            </DetailRow>
            {r.nit && (
              <DetailRow icon={Hash} label="NIT">
                {r.nit}
              </DetailRow>
            )}
            {r.siteOrSocial && (
              <DetailRow icon={Globe} label="Sitio o redes">
                {/^https?:\/\//i.test(r.siteOrSocial) ? (
                  <a
                    className="text-primary underline-offset-4 hover:underline"
                    href={r.siteOrSocial}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                  >
                    {r.siteOrSocial}
                  </a>
                ) : (
                  r.siteOrSocial
                )}
              </DetailRow>
            )}
            <DetailRow icon={ShieldCheck} label="Autorizó el tratamiento de datos">
              {formatDateTime(r.consentAt)}
            </DetailRow>
          </div>
        </SheetSection>

        {r.message && (
          <SheetSection title="Mensaje">
            <div className="flex gap-3 rounded-xl bg-muted/50 p-3.5">
              <MessageSquareText
                className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              <p className="min-w-0 whitespace-pre-line break-words text-sm">{r.message}</p>
            </div>
          </SheetSection>
        )}

        <Separator />

        <SheetSection
          title="Notas internas"
          aside={
            r.reviewedBy && r.reviewedAt ? (
              <span className="flex items-center gap-1 text-muted-foreground text-xs">
                <CalendarClock className="size-3.5" aria-hidden="true" />
                {r.reviewedBy.fullName} · {formatRelative(r.reviewedAt)}
              </span>
            ) : null
          }
        >
          <Textarea
            aria-label="Notas internas"
            placeholder="Acuerdos, llamadas, condiciones del servicio… (solo las ve la plataforma)"
            value={notes}
            maxLength={5000}
            rows={4}
            onChange={(e) => setNotes(e.target.value)}
          />
          <div className="flex justify-end">
            <Button
              size="sm"
              variant="outline"
              disabled={!notesDirty}
              loading={update.isPending && update.variables?.notes !== undefined}
              onClick={() =>
                update.mutate(
                  { notes },
                  {
                    onSuccess: () => toast.success('Notas guardadas'),
                    onError: (e) => toast.error(e.message),
                  },
                )
              }
            >
              Guardar notas
            </Button>
          </div>
        </SheetSection>
      </div>

      {!approved && (
        <SheetFooter className="sticky bottom-0 border-t bg-popover/95 backdrop-blur">
          <Button onClick={() => setApproveOpen(true)}>
            <CheckCircle2 />
            Aprobar y crear inmobiliaria
          </Button>
          <div className="grid grid-cols-2 gap-2">
            {r.status === 'contacted' ? (
              <Button
                variant="outline"
                onClick={() => setStatus('new')}
                disabled={update.isPending}
              >
                <RotateCcw />
                Volver a nueva
              </Button>
            ) : (
              <Button
                variant="outline"
                onClick={() => setStatus('contacted')}
                disabled={update.isPending}
              >
                <PhoneCall />
                Contactada
              </Button>
            )}
            {r.status === 'rejected' ? (
              <Button
                variant="outline"
                onClick={() => setStatus('new')}
                disabled={update.isPending}
              >
                <RotateCcw />
                Reabrir
              </Button>
            ) : (
              <Button
                variant="outline"
                className="text-destructive hover:text-destructive"
                onClick={() => setStatus('rejected')}
                disabled={update.isPending}
              >
                <XCircle />
                Rechazar
              </Button>
            )}
          </div>
        </SheetFooter>
      )}

      <ApproveDialog request={r} open={approveOpen} onOpenChange={setApproveOpen} />
    </>
  )
}
