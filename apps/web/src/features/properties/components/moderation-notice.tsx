import type {
  MediaModeration,
  ModerationFlag,
  PropertyMedia,
  PropertyModeration,
} from '@inmobiliaria/contracts'
import { EyeOff, ImageOff, Info, TriangleAlert } from 'lucide-react'
import { m } from 'motion/react'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { slideUp } from '@/motion/presets'
import { BlockedCardHint, BlockedNotice, blockedMessage } from './blocked-notice'

export { previewSrc } from './media-preview'

/*
 * Avisos de moderación en el panel. Ni el texto ni el precio retienen la
 * publicación: lo que marca el filtro es una ALERTA con el motivo en lenguaje simple y qué hacer
 * (se limpia sola al corregir el dato). Lo único que saca una propiedad del portal es la
 * ocultación manual de la plataforma (con su motivo) y, automática, una foto o video con
 * contenido adulto de alta confianza (`blocked`, `blocked-notice.tsx`): se publica sola al quitarla.
 */

const alertsOf = (moderation?: PropertyModeration): ModerationFlag[] =>
  moderation?.flags.filter((f) => f.severity === 'warning') ?? []

/** Insignia junto al estado: oculta por la plataforma, o con datos por revisar. */
export function ModerationBadge({
  moderation,
  className,
}: {
  moderation?: PropertyModeration
  className?: string
}) {
  if (!moderation) return null
  if (moderation.status === 'blocked') {
    return (
      <Badge
        variant="destructive"
        className={className}
        title={blockedMessage(moderation.blockedMedia)}
      >
        <ImageOff aria-hidden="true" />
        No publicada
      </Badge>
    )
  }
  if (moderation.status === 'hidden') {
    return (
      <Badge
        variant="destructive"
        className={className}
        title={moderation.reason ?? 'Oculta por la plataforma'}
      >
        <EyeOff aria-hidden="true" />
        Oculta
      </Badge>
    )
  }
  const alerts = alertsOf(moderation)
  if (alerts.length === 0) return null
  return (
    <Badge variant="warning" className={className} title={alerts.map((f) => f.message).join('\n')}>
      <TriangleAlert aria-hidden="true" />
      {alerts.length === 1 ? 'Revisa un dato' : `Revisa ${alerts.length} datos`}
    </Badge>
  )
}

/**
 * Motivo corto en la tarjeta de la lista: la primera alerta (o la ocultación), en dos líneas
 * como mucho. El detalle completo está en la ficha.
 */
export function ModerationCardHint({
  moderation,
  className,
}: {
  moderation?: PropertyModeration
  className?: string
}) {
  if (!moderation) return null
  if (moderation.status === 'blocked') return <BlockedCardHint moderation={moderation} />
  const hidden = moderation.status === 'hidden'
  const alerts = alertsOf(moderation)
  if (!hidden && alerts.length === 0) return null
  const text = hidden
    ? `Oculta por la plataforma${moderation.reason ? `: ${moderation.reason}` : ''}`
    : (alerts[0]?.message ?? '')
  return (
    <p
      className={cn(
        'flex items-start gap-1.5 rounded-lg px-2 py-1.5 text-xs leading-snug',
        hidden
          ? 'bg-destructive/[0.07] text-destructive dark:bg-destructive/15'
          : 'bg-warning/12 text-warning-foreground dark:bg-warning/12 dark:text-warning',
        className,
      )}
    >
      {hidden ? (
        <EyeOff className="mt-px size-3.5 shrink-0" aria-hidden="true" />
      ) : (
        <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
      )}
      <span className="line-clamp-2 min-w-0 break-words">
        {text}
        {!hidden && alerts.length > 1 && (
          <span className="opacity-80"> (+{alerts.length - 1} más)</span>
        )}
      </span>
    </p>
  )
}

function FlagList({ flags }: { flags: ModerationFlag[] }) {
  return (
    <ul className="grid gap-1.5">
      {flags.map((f) => (
        <li key={`${f.source}:${f.code}:${f.field}:${f.message}`} className="flex gap-2">
          <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />
          <span className="min-w-0 break-words text-foreground">{f.message}</span>
        </li>
      ))}
    </ul>
  )
}

/**
 * Fotos/videos ocultos que NO impiden publicar (ocultados a mano por la plataforma); los que la
 * dejan sin publicar los señala `BlockedNotice`.
 */
export const hiddenMediaOf = (media: readonly PropertyMedia[] | undefined) =>
  (media ?? []).filter(
    (x) => x.moderation?.status === 'rejected' && !x.moderation.blocksPublication,
  )

/**
 * Aviso destacado (ficha y formulario): oculta por la plataforma (motivo y qué hacer), datos
 * con alerta (publicada igual) y fotos/videos ocultos. Los consejos (`info`) van aparte.
 */
export function ModerationNotice({
  moderation,
  media,
  propertyId,
  className,
  context = 'detail',
}: {
  moderation?: PropertyModeration
  /** Multimedia de la propiedad (para contar lo que se ocultó). */
  media?: readonly PropertyMedia[]
  /** Para el atajo «Cambiar fotos» de la ficha. */
  propertyId?: string
  className?: string
  context?: 'detail' | 'form'
}) {
  if (!moderation) return null
  const tips = moderation.flags.filter((f) => f.severity === 'info')
  const alerts = alertsOf(moderation)
  const hiddenMedia = hiddenMediaOf(media)
  const hidden = moderation.status === 'hidden'
  const blocked = moderation.status === 'blocked'
  if (!hidden && !blocked && alerts.length === 0 && hiddenMedia.length === 0 && tips.length === 0)
    return null

  return (
    <div className={cn('grid gap-3', className)}>
      {blocked && (
        <BlockedNotice moderation={moderation} propertyId={propertyId} context={context} />
      )}
      {hidden && (
        <m.aside
          variants={slideUp}
          initial="hidden"
          animate="visible"
          role="status"
          aria-label="Propiedad oculta por la plataforma"
          className="grid gap-2 rounded-2xl border border-destructive/30 bg-destructive/[0.06] px-4 py-3.5 text-sm sm:px-5 dark:bg-destructive/10"
        >
          <div className="flex items-start gap-3">
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-destructive/12 text-destructive">
              <EyeOff className="size-4" aria-hidden="true" />
            </span>
            <div className="grid min-w-0 gap-1">
              <p className="font-semibold text-foreground">La plataforma ocultó esta propiedad</p>
              <p className="text-muted-foreground">
                No sale en el portal ni la ofrece el Empleado IA.{' '}
                {context === 'form'
                  ? 'Corrige lo indicado y guarda: la plataforma la revisará de nuevo.'
                  : 'Edítala para corregir lo indicado y la plataforma la revisará de nuevo.'}
              </p>
              {moderation.reason && (
                <p className="break-words rounded-lg bg-card/80 px-3 py-2 text-foreground ring-1 ring-border">
                  <span className="font-medium">Motivo: </span>
                  {moderation.reason}
                </p>
              )}
            </div>
          </div>
        </m.aside>
      )}

      {(alerts.length > 0 || hiddenMedia.length > 0) && (
        <m.aside
          variants={slideUp}
          initial="hidden"
          animate="visible"
          role="status"
          aria-label="Avisos del filtro automático"
          className="grid gap-2 rounded-2xl border border-warning/40 bg-warning/8 px-4 py-3.5 text-sm sm:px-5 dark:bg-warning/10"
        >
          <div className="flex items-start gap-3">
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-warning/20 text-warning-foreground dark:text-warning">
              <TriangleAlert className="size-4" aria-hidden="true" />
            </span>
            <div className="grid min-w-0 gap-1.5">
              <p className="font-semibold text-foreground">
                {alerts.length > 0 ? 'Revisa estos datos' : 'Revisa sus fotos y videos'}
              </p>
              {alerts.length > 0 && (
                <>
                  <FlagList flags={alerts} />
                  <p className="text-muted-foreground text-xs">
                    {hidden || blocked
                      ? 'El aviso desaparece solo cuando corrijas el dato.'
                      : 'La propiedad ya está publicada. El aviso desaparece solo cuando corrijas el dato.'}
                  </p>
                </>
              )}
              {hiddenMedia.length > 0 && (
                <p className="text-muted-foreground">
                  {hiddenMedia.length === 1
                    ? 'La plataforma ocultó 1 foto o video del portal (el motivo está en el archivo).'
                    : `La plataforma ocultó ${hiddenMedia.length} fotos o videos del portal (el motivo está en cada archivo).`}{' '}
                  El resto sigue publicado. Si es un error, escribe a soporte; si no, reemplázalos.
                </p>
              )}
            </div>
          </div>
        </m.aside>
      )}

      {tips.length > 0 && (
        <m.aside
          variants={slideUp}
          initial="hidden"
          animate="visible"
          aria-label="Consejos para el anuncio"
          className="flex gap-3 rounded-2xl border bg-muted/40 px-4 py-3 text-sm"
        >
          <Info className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
          <ul className="grid gap-1 text-muted-foreground">
            {tips.map((f) => (
              <li key={`${f.code}:${f.field}`}>{f.message}</li>
            ))}
          </ul>
        </m.aside>
      )}
    </div>
  )
}

/** Capa sobre una foto o video del gestor: oculta (sin versión pública) o con alerta. */
export function MediaModerationOverlay({ moderation }: { moderation?: MediaModeration }) {
  if (!moderation || moderation.status === 'pending') return null
  const hidden = moderation.status === 'rejected'
  if (!hidden && !moderation.reason) return null
  return (
    <div
      className={cn(
        'pointer-events-none absolute inset-x-0 top-0 grid gap-0.5 p-2 text-left text-white',
        'bg-gradient-to-b to-transparent',
        hidden ? 'from-destructive/90' : 'from-black/75',
      )}
    >
      <span className="inline-flex w-fit items-center gap-1 rounded-full bg-black/45 px-2 py-0.5 font-semibold text-[0.65rem] backdrop-blur-sm">
        {hidden ? (
          <EyeOff className="size-3" aria-hidden="true" />
        ) : (
          <TriangleAlert className="size-3" aria-hidden="true" />
        )}
        {moderation.blocksPublication
          ? 'Impide publicar'
          : hidden
            ? 'Oculta del portal'
            : 'Con aviso'}
      </span>
      {moderation.reason && (
        <span className="line-clamp-3 text-[0.7rem] leading-snug [text-shadow:0_1px_2px_rgb(0_0_0/0.5)]">
          {moderation.reason}
        </span>
      )}
    </div>
  )
}
