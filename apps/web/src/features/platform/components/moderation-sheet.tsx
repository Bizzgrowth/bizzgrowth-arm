import type { ModerationPropertyDetail } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import {
  BedDouble,
  Building,
  CalendarClock,
  Check,
  Eye,
  EyeOff,
  MapPin,
  Ruler,
  TriangleAlert,
  Wallet,
} from 'lucide-react'
import { useState } from 'react'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { formatRelative } from '@/components/shared/formatters'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { amenityLabel, OPERATION_LABELS, PROPERTY_TYPE_LABELS } from '@/lib/labels'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { moderationPropertyDetailQuery, useDecideProperty } from '../api'
import {
  mediaSrc,
  ScoreBar,
  SEVERITY_STYLE,
  SensitivePreview,
  TenantChip,
} from './moderation-page/shared'
import { DetailRow, SheetSection, SheetSkeleton } from './parts'

const num = (n: number | null | undefined, unit = '') =>
  n === null || n === undefined ? '—' : `${new Intl.NumberFormat('es-CO').format(n)}${unit}`
const money = (n: number | null, currency: string) =>
  n === null
    ? '—'
    : new Intl.NumberFormat('es-CO', {
        style: 'currency',
        currency,
        maximumFractionDigits: 0,
      }).format(n)

/** Panel lateral de una propiedad con alertas: todo lo que hace falta para decidir. */
export function ModerationSheet({ id, onClose }: { id: string | undefined; onClose: () => void }) {
  const detail = useQuery({ ...moderationPropertyDetailQuery(id ?? ''), enabled: !!id })
  return (
    <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-xl">
        {detail.data ? (
          <PropertyReview p={detail.data} onDone={onClose} />
        ) : detail.isError ? (
          <SheetHeader>
            <SheetTitle>Propiedad no disponible</SheetTitle>
            <SheetDescription>{detail.error.message}</SheetDescription>
          </SheetHeader>
        ) : (
          <>
            <SheetHeader className="sr-only">
              <SheetTitle>Cargando propiedad</SheetTitle>
              <SheetDescription>Cargando el detalle para moderar</SheetDescription>
            </SheetHeader>
            <SheetSkeleton />
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}

function PropertyReview({ p, onDone }: { p: ModerationPropertyDetail; onDone: () => void }) {
  const decide = useDecideProperty(p.id)
  const [hideOpen, setHideOpen] = useState(false)
  const hidden = p.moderation.status === 'hidden'
  // Sin publicar por una foto/video para adultos (se publica sola al quitarla).
  const blocked = p.moderation.status === 'blocked'
  const open = p.alertStatus === 'open'
  const flags = p.moderation.flags
  const mediaHidden = p.gallery.filter((g) => g.media?.status === 'rejected').length
  const done = (msg: string) => ({
    onSuccess: () => {
      toast.success(msg)
      onDone()
    },
    onError: (e: Error) => toast.error(e.message),
  })

  return (
    <>
      <SheetHeader className="gap-2 border-b">
        <div className="flex flex-wrap items-center gap-2">
          {hidden ? (
            <Badge variant="destructive">
              <EyeOff aria-hidden="true" />
              Oculta
            </Badge>
          ) : blocked ? (
            <Badge variant="destructive">
              <EyeOff aria-hidden="true" />
              No publicada
            </Badge>
          ) : (
            <Badge variant="success">Publicada</Badge>
          )}
          {open && (
            <Badge variant="warning">
              <TriangleAlert aria-hidden="true" />
              Alertas sin revisar
            </Badge>
          )}
          {p.alertStatus === 'reviewed' && <Badge variant="soft">Revisada</Badge>}
          <Badge variant="secondary">
            {PROPERTY_TYPE_LABELS[p.propertyType]} · {OPERATION_LABELS[p.operationType]}
          </Badge>
        </div>
        <SheetTitle className="break-words text-xl">{p.title}</SheetTitle>
        <SheetDescription className="grid gap-1">
          <TenantChip tenant={p.tenant} />
          <span className="flex flex-wrap items-center gap-x-2 text-xs">
            {p.propertyCode && <span>{p.propertyCode}</span>}
            <span>Actualizada {formatRelative(p.updatedAt)}</span>
          </span>
        </SheetDescription>
      </SheetHeader>

      <div className="grid gap-6 p-5">
        {blocked && (
          <p className="break-words rounded-xl border border-destructive/30 bg-destructive/[0.06] px-3.5 py-2.5 text-sm">
            No se publica: tiene una foto o video que el filtro detectó como contenido para adultos.
            Se publicará sola cuando la inmobiliaria lo quite o lo reemplace (o si vuelves a mostrar
            el archivo porque fue un error). No requiere acción.
          </p>
        )}
        {hidden && p.moderation.reason && (
          <p className="break-words rounded-xl border border-destructive/30 bg-destructive/[0.06] px-3.5 py-2.5 text-sm">
            <span className="font-medium">Motivo enviado: </span>
            {p.moderation.reason}
          </p>
        )}

        {flags.length > 0 && (
          <SheetSection title="Alertas automáticas">
            <ul className="grid gap-1.5">
              {flags.map((f) => (
                <li
                  key={`${f.source}:${f.code}:${f.field}`}
                  className={cn('rounded-lg px-3 py-2 text-sm', SEVERITY_STYLE[f.severity])}
                >
                  <span className="break-words">{f.message}</span>
                  <span className="ml-1.5 text-xs opacity-75">
                    {f.source === 'ai' ? '· IA' : '· reglas'}
                  </span>
                </li>
              ))}
            </ul>
          </SheetSection>
        )}

        <SheetSection
          title={`Fotos y videos (${p.gallery.length})`}
          aside={mediaHidden > 0 && <Badge variant="destructive">{mediaHidden} oculta(s)</Badge>}
        >
          {p.gallery.length === 0 ? (
            <p className="text-muted-foreground text-sm">Sin fotos ni videos.</p>
          ) : (
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {p.gallery.map((g) => {
                const sensitive =
                  !!g.media && (g.media.status === 'rejected' || !!g.media.alertStatus)
                return (
                  <li key={g.url} className="grid gap-1">
                    <div className="relative">
                      <SensitivePreview
                        src={mediaSrc(g.previewUrl)}
                        alt={g.kind === 'video' ? 'Video de la propiedad' : 'Foto de la propiedad'}
                        sensitive={sensitive}
                        kind={g.kind}
                        className="aspect-[4/3] w-full rounded-lg"
                      />
                      {g.media && (g.media.status === 'rejected' || g.media.alertStatus) && (
                        <Badge
                          variant={g.media.status === 'rejected' ? 'destructive' : 'warning'}
                          className="pointer-events-none absolute top-1.5 left-1.5 bg-card/95"
                        >
                          {g.media.blocksPublication
                            ? 'Impide publicar'
                            : g.media.status === 'rejected'
                              ? 'Oculta'
                              : 'Con aviso'}
                        </Badge>
                      )}
                    </div>
                    {g.media && (g.media.status === 'rejected' || g.media.alertStatus) && (
                      <ScoreBar score={g.media.score} />
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </SheetSection>

        <SheetSection title="Anuncio">
          {p.description ? (
            <p className="whitespace-pre-line break-words text-sm leading-relaxed">
              {p.description}
            </p>
          ) : (
            <p className="text-muted-foreground text-sm">Sin descripción.</p>
          )}
          {p.amenities.length > 0 && (
            <ul className="flex flex-wrap gap-1.5" aria-label="Amenidades">
              {p.amenities.map((a) => (
                <li key={a} className="rounded-full bg-muted px-2.5 py-0.5 text-xs">
                  {amenityLabel(a)}
                </li>
              ))}
            </ul>
          )}
        </SheetSection>

        <SheetSection title="Datos">
          <div className="grid gap-3 sm:grid-cols-2">
            <DetailRow icon={Wallet} label="Precio">
              {p.operationType === 'rent'
                ? money(p.rentPrice ?? p.price, p.currency)
                : money(p.price, p.currency)}
            </DetailRow>
            <DetailRow icon={MapPin} label="Ubicación">
              {[p.zone, p.city].filter(Boolean).join(', ')}
            </DetailRow>
            <DetailRow icon={Ruler} label="Área total · construida">
              {num(p.totalArea, ' m²')} · {num(p.builtArea, ' m²')}
            </DetailRow>
            <DetailRow icon={BedDouble} label="Habitaciones · baños · parqueaderos">
              {num(p.bedrooms)} · {num(p.bathrooms)} · {num(p.parkingSpots)}
            </DetailRow>
            <DetailRow icon={Building} label="Estrato · año">
              {num(p.stratum)} · {p.yearBuilt ?? '—'}
            </DetailRow>
            <DetailRow icon={CalendarClock} label="Creada">
              {formatRelative(p.createdAt)}
            </DetailRow>
          </div>
        </SheetSection>
      </div>

      <SheetFooter className="sticky bottom-0 grid grid-cols-2 gap-2 border-t bg-popover/95 backdrop-blur">
        {hidden ? (
          <Button
            variant="outline"
            loading={decide.isPending && decide.variables?.decision === 'unhide'}
            onClick={() =>
              decide.mutate(
                { decision: 'unhide' },
                done('Visible de nuevo en el portal y el Empleado IA'),
              )
            }
          >
            <Eye />
            Volver a mostrar
          </Button>
        ) : (
          <Button
            variant="outline"
            className="text-destructive hover:text-destructive"
            onClick={() => setHideOpen(true)}
          >
            <EyeOff />
            Ocultar del portal
          </Button>
        )}
        <Button
          disabled={!open}
          loading={decide.isPending && decide.variables?.decision === 'reviewed'}
          onClick={() =>
            decide.mutate(
              { decision: 'reviewed' },
              done(hidden ? 'Revisada: sigue oculta' : 'Revisada: sigue publicada'),
            )
          }
        >
          <Check />
          {open ? 'Marcar revisada' : 'Sin alertas por revisar'}
        </Button>
      </SheetFooter>

      <ConfirmDialog
        open={hideOpen}
        onOpenChange={setHideOpen}
        title="Ocultar la propiedad"
        description="Sale del portal, del catálogo, de Wasi y del Empleado IA hasta que la vuelvas a mostrar. La inmobiliaria verá tu motivo; si la corrige, volverá a esta lista."
        confirmLabel="Ocultar"
        destructive
        loading={decide.isPending}
        reason={{
          label: 'Motivo (lo verá la inmobiliaria)',
          placeholder: 'Ej.: el precio no corresponde; las fotos no son del inmueble',
          required: true,
          maxLength: 500,
        }}
        onConfirm={(reason) =>
          decide.mutate(
            { decision: 'hide', reason },
            {
              onSuccess: () => {
                setHideOpen(false)
                toast.success('Oculta: la inmobiliaria verá el motivo')
                onDone()
              },
              onError: (e) => toast.error(e.message),
            },
          )
        }
      />
    </>
  )
}
