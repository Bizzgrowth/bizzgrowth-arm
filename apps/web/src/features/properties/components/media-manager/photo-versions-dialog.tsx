import { COPILOT_IMAGE_MODEL_DEFAULT, type CopilotPhotoVersion } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { ImageOff } from 'lucide-react'
import { ResponsiveDialog } from '@/components/shared/responsive-dialog'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { photoVersionsQuery } from '@/features/copilot/images-api'
import { cn } from '@/lib/utils'

/*
 * «Versiones» de una foto (ficha › Fotos y videos): la original y las vistas previas que el
 * copiloto hizo a partir de ella, con su instrucción, quién la pidió, cuándo y cuál quedó guardada.
 * Las vistas previas nunca guardadas vencen (se borra el archivo) a los días configurados.
 */

const STATE: Record<
  CopilotPhotoVersion['state'],
  { label: string; variant: 'outline' | 'soft' | 'success' | 'secondary' }
> = {
  original: { label: 'Original', variant: 'outline' },
  preview: { label: 'Vista previa', variant: 'soft' },
  saved: { label: 'Guardada', variant: 'success' },
  expired: { label: 'Vencida', variant: 'secondary' },
}

const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('es-CO', {
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
      })
    : null

const usd = (n: number | null) =>
  // Espacios duros: «≈ US$ 0,034» nunca se parte en dos líneas.
  n === null ? null : `≈ US$ ${n.toLocaleString('es-CO', { maximumFractionDigits: 3 })}`

function title(v: CopilotPhotoVersion) {
  if (v.number === null) return 'Foto original'
  return v.basedOn === null ? `Versión ${v.number}` : `Versión ${v.number} (sobre la ${v.basedOn})`
}

function VersionItem({ v }: { v: CopilotPhotoVersion }) {
  const meta = [
    v.memberName,
    when(v.createdAt),
    v.model && v.model !== COPILOT_IMAGE_MODEL_DEFAULT ? v.model : null,
    usd(v.costUsd),
  ].filter(Boolean)
  return (
    <li
      className={cn(
        'grid grid-cols-[5.5rem_minmax(0,1fr)] items-start gap-3 rounded-xl border p-2.5 sm:grid-cols-[7rem_minmax(0,1fr)]',
        v.state === 'saved' && 'border-success/40 bg-success/[0.04]',
      )}
    >
      <div className="aspect-[4/3] overflow-hidden rounded-lg bg-muted">
        {v.url ? (
          <img
            src={v.url}
            alt={title(v)}
            loading="lazy"
            decoding="async"
            className="size-full object-cover"
          />
        ) : (
          <div className="grid size-full place-items-center text-muted-foreground">
            <ImageOff className="size-5" aria-hidden="true" />
            <span className="sr-only">Archivo vencido</span>
          </div>
        )}
      </div>
      <div className="grid min-w-0 gap-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-medium text-sm">{title(v)}</span>
          <Badge variant={STATE[v.state].variant}>{STATE[v.state].label}</Badge>
        </div>
        {v.instruction && <p className="text-pretty break-words text-sm">«{v.instruction}»</p>}
        {meta.length > 0 && <p className="text-muted-foreground text-xs">{meta.join(' · ')}</p>}
      </div>
    </li>
  )
}

export function PhotoVersionsDialog({
  propertyId,
  url,
  index,
  onOpenChange,
}: {
  propertyId: string
  /** Foto elegida (null = cerrado). */
  url: string | null
  index: number
  onOpenChange: (open: boolean) => void
}) {
  const q = useQuery(photoVersionsQuery(propertyId, url ?? '', !!url))
  const versions = q.data?.versions ?? []
  return (
    <ResponsiveDialog
      open={!!url}
      onOpenChange={onOpenChange}
      title={`Versiones de la foto ${index + 1}`}
      description="La original y lo que se hizo con IA desde el copiloto. Las vistas previas que no se guardan vencen solas."
      className="sm:max-w-xl"
    >
      {q.isPending ? (
        <div className="grid gap-2">
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-24 w-full rounded-xl" />
        </div>
      ) : q.isError ? (
        <p className="text-destructive text-sm">{q.error.message}</p>
      ) : versions.length <= 1 ? (
        <p className="rounded-xl bg-muted/60 px-3 py-2.5 text-sm">
          Esta foto no tiene versiones con IA: es la original.
        </p>
      ) : (
        <ol className="grid max-h-[60dvh] gap-2 overflow-y-auto pr-0.5">
          {[...versions].reverse().map((v) => (
            <VersionItem key={v.id} v={v} />
          ))}
        </ol>
      )}
    </ResponsiveDialog>
  )
}
