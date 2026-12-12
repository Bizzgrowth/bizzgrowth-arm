import type { PlatformInvitation, PlatformTenantDetail } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import {
  CalendarDays,
  ExternalLink,
  Link2,
  MailPlus,
  MapPin,
  PauseCircle,
  PlayCircle,
  ShieldAlert,
} from 'lucide-react'
import { useId, useState } from 'react'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { CopyButton } from '@/components/shared/copy-button'
import { formatDate, formatRelative } from '@/components/shared/formatters'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { toast } from '@/lib/toast'
import { cn, initials } from '@/lib/utils'
import { tenantDetailQuery, useResendInvite, useSetTenantStatus, useUpdateTenant } from '../api'
import { TENANT_STATUS_LABELS } from '../labels'
import { ModerationSection } from './moderation-mode'
import { DetailRow, Metric, SheetSection, SheetSkeleton } from './parts'

const ADMIN_STATUS: Record<
  PlatformTenantDetail['admins'][number]['status'],
  { label: string; variant: 'success' | 'warning' | 'secondary' }
> = {
  active: { label: 'Activo', variant: 'success' },
  invited: { label: 'Invitado', variant: 'warning' },
  inactive: { label: 'Desactivado', variant: 'secondary' },
}

export function TenantSheet({ id, onClose }: { id: string | undefined; onClose: () => void }) {
  const detail = useQuery({ ...tenantDetailQuery(id ?? ''), enabled: !!id })
  return (
    <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-lg">
        {detail.data ? (
          <TenantDetail tenant={detail.data} />
        ) : detail.isError ? (
          <SheetHeader>
            <SheetTitle>Inmobiliaria no disponible</SheetTitle>
            <SheetDescription>{detail.error.message}</SheetDescription>
          </SheetHeader>
        ) : (
          <>
            <SheetHeader className="sr-only">
              <SheetTitle>Cargando inmobiliaria</SheetTitle>
              <SheetDescription>Cargando el detalle de la inmobiliaria</SheetDescription>
            </SheetHeader>
            <SheetSkeleton />
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}

function TenantDetail({ tenant: t }: { tenant: PlatformTenantDetail }) {
  const update = useUpdateTenant(t.id)
  const status = useSetTenantStatus(t.id)
  const resend = useResendInvite(t.id)
  const [suspendOpen, setSuspendOpen] = useState(false)
  const [invitation, setInvitation] = useState<PlatformInvitation | null>(null)
  const portalId = useId()
  const suspended = t.status === 'suspended'
  const pendingAdmin = t.admins.find((a) => a.status === 'invited')

  return (
    <>
      <SheetHeader className="gap-2 border-b">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={suspended ? 'destructive' : 'success'}>
            {TENANT_STATUS_LABELS[t.status]}
          </Badge>
          <Badge variant={t.visibleInPortal ? 'soft' : 'secondary'}>
            {t.visibleInPortal ? 'Visible en el portal' : 'Fuera del portal'}
          </Badge>
        </div>
        <SheetTitle className="break-words text-xl">{t.name}</SheetTitle>
        <SheetDescription className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>/{t.slug}</span>
          {t.city && (
            <span className="inline-flex items-center gap-1">
              <MapPin className="size-3.5" aria-hidden="true" />
              {t.city}
            </span>
          )}
        </SheetDescription>
      </SheetHeader>

      <div className="grid gap-6 p-5">
        {suspended && (
          <div className="flex gap-3 rounded-xl border border-destructive/30 bg-destructive/8 p-4">
            <ShieldAlert className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden="true" />
            <div className="grid min-w-0 gap-1 text-sm">
              <span className="font-medium">
                Suspendida {t.suspendedAt ? formatRelative(t.suspendedAt) : ''}
              </span>
              {t.suspendedReason && (
                <span className="break-words text-muted-foreground">
                  Motivo interno: {t.suspendedReason}
                </span>
              )}
              <span className="text-muted-foreground text-xs">
                Su panel muestra un aviso y sus inmuebles no salen en el portal.
              </span>
            </div>
          </div>
        )}

        <SheetSection title="Actividad">
          <div className="grid grid-cols-2 gap-2">
            <Metric label="Inmuebles activos" value={t.counts.activeProperties} />
            <Metric label="Inmuebles" value={t.counts.properties} />
            <Metric label="Leads" value={t.counts.leads} />
            <Metric label="Usuarios" value={t.counts.users} />
          </div>
        </SheetSection>

        <SheetSection title="Portal">
          <div
            className={cn(
              'flex items-start justify-between gap-4 rounded-xl border p-3.5',
              suspended && 'opacity-70',
            )}
          >
            <label htmlFor={portalId} className="grid min-w-0 gap-0.5">
              <span className="font-medium text-sm">Publicar sus inmuebles en el portal</span>
              <span className="text-muted-foreground text-xs">
                Decisión de la plataforma (la inmobiliaria no puede cambiarla).
                {!t.tenantCatalogEnabled && ' Además, la inmobiliaria apagó su catálogo.'}
                {suspended && ' Mientras esté suspendida no sale en el portal.'}
              </span>
            </label>
            <Switch
              id={portalId}
              checked={t.portalEnabled}
              disabled={update.isPending}
              onCheckedChange={(v) =>
                update.mutate(
                  { portalEnabled: v },
                  {
                    onSuccess: () =>
                      toast.success(v ? 'Publicada en el portal' : 'Oculta del portal'),
                    onError: (e) => toast.error(e.message),
                  },
                )
              }
            />
          </div>
          <a
            href={t.publicCatalogUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex w-fit items-center gap-1.5 text-primary text-sm underline-offset-4 hover:underline"
          >
            <ExternalLink className="size-3.5" aria-hidden="true" />
            Ver su catálogo público
          </a>
        </SheetSection>

        <ModerationSection tenant={t} />

        <SheetSection
          title="Administradores"
          aside={
            pendingAdmin && (
              <Button
                size="sm"
                variant="ghost"
                loading={resend.isPending}
                onClick={() =>
                  resend.mutate(undefined, {
                    onSuccess: (inv) => {
                      setInvitation(inv)
                      toast.success(
                        inv.emailSent ? `Invitación reenviada a ${inv.email}` : 'Enlace generado',
                      )
                    },
                    onError: (e) => toast.error(e.message),
                  })
                }
              >
                <MailPlus />
                Reenviar invitación
              </Button>
            )
          }
        >
          <ul className="grid gap-2">
            {t.admins.map((a) => (
              <li
                key={a.id}
                className="flex min-w-0 items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <Avatar className="size-9">
                    {a.avatarUrl && <AvatarImage src={a.avatarUrl} alt="" />}
                    <AvatarFallback>{initials(a.fullName)}</AvatarFallback>
                  </Avatar>
                  <span className="grid min-w-0 gap-0.5">
                    <span className="truncate font-medium text-sm">{a.fullName}</span>
                    <span className="truncate text-muted-foreground text-xs">{a.email}</span>
                  </span>
                </span>
                <Badge variant={ADMIN_STATUS[a.status].variant}>
                  {ADMIN_STATUS[a.status].label}
                </Badge>
              </li>
            ))}
            {t.admins.length === 0 && (
              <li className="text-muted-foreground text-sm">Sin administradores.</li>
            )}
          </ul>
          {invitation?.inviteUrl && (
            <div className="flex items-center gap-2">
              <Input
                readOnly
                value={invitation.inviteUrl}
                aria-label="Enlace de invitación"
                leading={<Link2 />}
              />
              <CopyButton value={invitation.inviteUrl} label="Copiar enlace" />
            </div>
          )}
        </SheetSection>

        <SheetSection title="Datos">
          <DetailRow icon={CalendarDays} label="Creada">
            {formatDate(t.createdAt)}
          </DetailRow>
        </SheetSection>
      </div>

      <SheetFooter className="sticky bottom-0 border-t bg-popover/95 backdrop-blur">
        {suspended ? (
          <Button
            loading={status.isPending}
            onClick={() =>
              status.mutate(
                { suspend: false },
                {
                  onSuccess: () => toast.success(`${t.name} reactivada`),
                  onError: (e) => toast.error(e.message),
                },
              )
            }
          >
            <PlayCircle />
            Reactivar inmobiliaria
          </Button>
        ) : (
          <Button
            variant="outline"
            className="text-destructive hover:text-destructive"
            onClick={() => setSuspendOpen(true)}
          >
            <PauseCircle />
            Suspender inmobiliaria
          </Button>
        )}
      </SheetFooter>

      <ConfirmDialog
        open={suspendOpen}
        onOpenChange={setSuspendOpen}
        title={`Suspender ${t.name}`}
        description="Su equipo podrá entrar, pero verá un aviso y sus inmuebles saldrán del portal y de su catálogo público. Puedes reactivarla cuando quieras."
        confirmLabel="Suspender"
        destructive
        loading={status.isPending}
        reason={{
          label: 'Motivo (interno, queda en la auditoría)',
          placeholder: 'Ej.: pago pendiente, contenido en revisión…',
          required: true,
          maxLength: 500,
        }}
        onConfirm={(reason) =>
          status.mutate(
            { suspend: true, reason },
            {
              onSuccess: () => {
                setSuspendOpen(false)
                toast.success(`${t.name} suspendida`)
              },
              onError: (e) => toast.error(e.message),
            },
          )
        }
      />
    </>
  )
}
