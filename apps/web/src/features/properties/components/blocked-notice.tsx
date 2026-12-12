import type { BlockedMediaRef, PropertyModeration } from '@inmobiliaria/contracts'
import { Link } from '@tanstack/react-router'
import { Clapperboard, ImageOff, Images } from 'lucide-react'
import { m } from 'motion/react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { slideUp } from '@/motion/presets'
import { previewSrc } from './media-preview'

/*
 * (decisión del usuario: "si detectaba algo [adulto] en las imágenes, cancelaba la
 * publicación"): una foto/video con contenido adulto de alta confianza deja la propiedad SIN
 * PUBLICAR (`moderation.status = 'blocked'`) hasta que la inmobiliaria la quite o la reemplace;
 * entonces se publica sola, sin aprobación de nadie. Aquí: el aviso de la ficha/formulario, la
 * pista de la tarjeta y la miniatura señalada (difuminada: es la vista previa privada).
 */

/** Primera frase del aviso, según qué se detectó. */
export function blockedTitle(blocked: readonly BlockedMediaRef[]): string {
  if (blocked.length > 1)
    return `No se publicó: ${blocked.length} fotos o videos parecen contenido para adultos.`
  return blocked[0]?.kind === 'video'
    ? 'No se publicó: un video parece contenido para adultos.'
    : 'No se publicó: una foto parece contenido para adultos.'
}

/** Qué hacer (sin aprobación de nadie: se publica sola). */
export function blockedAction(blocked: readonly BlockedMediaRef[]): string {
  if (blocked.length > 1) return 'Quítalos o reemplázalos y se publicará sola.'
  return blocked[0]?.kind === 'video'
    ? 'Quítalo o reemplázalo y se publicará sola.'
    : 'Quítala o reemplázala y se publicará sola.'
}

export const blockedMessage = (blocked: readonly BlockedMediaRef[]) =>
  `${blockedTitle(blocked)} ${blockedAction(blocked)}`

export const isBlocked = (moderation?: PropertyModeration) => moderation?.status === 'blocked'

/** Miniatura señalada: vista previa privada, difuminada, con borde de alerta. */
export function BlockedThumb({ media, className }: { media: BlockedMediaRef; className?: string }) {
  const url = previewSrc(media.previewUrl)
  const Icon = media.kind === 'video' ? Clapperboard : ImageOff
  return (
    <span
      className={cn(
        'relative grid shrink-0 place-items-center overflow-hidden rounded-lg bg-destructive/10 ring-2 ring-destructive/70',
        className,
      )}
    >
      {url && (
        <img
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          className="absolute inset-0 size-full scale-110 object-cover blur-[6px]"
        />
      )}
      <Icon
        className={cn('relative size-4', url ? 'text-white drop-shadow' : 'text-destructive')}
        aria-hidden="true"
      />
    </span>
  )
}

/** Pista corta en la tarjeta de la lista: el motivo y la foto señalada. */
export function BlockedCardHint({ moderation }: { moderation: PropertyModeration }) {
  const blocked = moderation.blockedMedia
  return (
    <p className="flex items-center gap-2 rounded-lg bg-destructive/[0.07] px-2 py-1.5 text-destructive text-xs leading-snug dark:bg-destructive/15">
      {blocked[0] ? (
        <BlockedThumb media={blocked[0]} className="size-9" />
      ) : (
        <ImageOff className="size-3.5 shrink-0" aria-hidden="true" />
      )}
      <span className="line-clamp-3 min-w-0 break-words">{blockedMessage(blocked)}</span>
    </p>
  )
}

/**
 * Aviso destacado de la ficha y el formulario: qué pasó, qué hacer, las fotos señaladas y el
 * atajo al gestor de fotos y videos.
 */
export function BlockedNotice({
  moderation,
  propertyId,
  context,
}: {
  moderation: PropertyModeration
  propertyId?: string
  context: 'detail' | 'form'
}) {
  const blocked = moderation.blockedMedia
  return (
    <m.aside
      variants={slideUp}
      initial="hidden"
      animate="visible"
      role="alert"
      aria-label="Propiedad sin publicar"
      className="grid gap-3 rounded-2xl border border-destructive/35 bg-destructive/[0.06] px-4 py-3.5 text-sm sm:px-5 dark:bg-destructive/10"
    >
      <div className="flex items-start gap-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-destructive/12 text-destructive">
          <ImageOff className="size-4" aria-hidden="true" />
        </span>
        <div className="grid min-w-0 flex-1 gap-1">
          <p className="font-semibold text-foreground">{blockedTitle(blocked)}</p>
          <p className="text-foreground">{blockedAction(blocked)}</p>
          <p className="text-muted-foreground text-xs">
            Mientras tanto no sale en el portal ni la ofrece el Empleado IA. Si es un error, escribe
            a soporte.
          </p>
        </div>
      </div>
      {(blocked.length > 0 || propertyId || context === 'form') && (
        <div className="flex flex-wrap items-center justify-between gap-3 sm:pl-11">
          {blocked.length > 0 && (
            <ul className="flex flex-wrap gap-2" aria-label="Fotos o videos señalados">
              {blocked.map((b) => (
                <li key={b.id}>
                  <BlockedThumb media={b} className="size-14" />
                  <span className="sr-only">{b.kind === 'video' ? 'Video' : 'Foto'} señalado</span>
                </li>
              ))}
            </ul>
          )}
          {context === 'form' ? (
            <Button asChild variant="outline" size="sm" className="ml-auto">
              <a href="#multimedia">
                <Images />
                Ir a las fotos
              </a>
            </Button>
          ) : (
            propertyId && (
              <Button asChild variant="outline" size="sm" className="ml-auto">
                <Link to="/properties/$id/edit" params={{ id: propertyId }} hash="multimedia">
                  <Images />
                  Cambiar fotos
                </Link>
              </Button>
            )
          )}
        </div>
      )}
    </m.aside>
  )
}
