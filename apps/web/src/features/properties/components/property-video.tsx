import type { PropertyMedia } from '@inmobiliaria/contracts'
import { AlertCircle, Clapperboard } from 'lucide-react'
import { VideoPlayer } from '@/components/ui/video-player'

/**
 * Un video del inmueble: reproductor propio si está listo; si aún se convierte en el servidor,
 * un marcador con el avance (la ficha se refresca sola al terminar); si falló, el motivo.
 */
export function PropertyVideo({
  url,
  media,
  title,
}: {
  url: string
  media?: Pick<
    PropertyMedia,
    'status' | 'posterUrl' | 'width' | 'height' | 'progress' | 'error' | 'variants' | 'hlsUrl'
  >
  title: string
}) {
  const aspect = media?.width && media.height ? media.width / media.height : 16 / 9
  if (media?.status === 'processing') {
    return (
      <div
        className="grid place-items-center gap-2 rounded-xl border border-dashed bg-muted/60 p-6 text-center"
        style={{ aspectRatio: '16 / 9' }}
      >
        <Clapperboard className="size-7 text-muted-foreground" aria-hidden="true" />
        <p className="font-medium text-sm">Procesando video…</p>
        <div
          role="progressbar"
          aria-label={`Procesando ${title}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={media.progress}
          className="h-1.5 w-40 overflow-hidden rounded-full bg-muted"
        >
          <div
            className="h-full origin-left rounded-full bg-primary transition-transform duration-500 motion-reduce:transition-none"
            style={{ transform: `scaleX(${Math.max(0.03, media.progress / 100)})` }}
          />
        </div>
        <p className="text-muted-foreground text-xs">
          Queda listo para ver y enviar por WhatsApp en unos minutos.
        </p>
      </div>
    )
  }
  if (media?.status === 'failed') {
    return (
      <div
        className="grid place-items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-6 text-center text-destructive"
        style={{ aspectRatio: '16 / 9' }}
      >
        <AlertCircle className="size-6" aria-hidden="true" />
        <p className="text-sm">{media.error ?? 'No se pudo procesar el video'}</p>
        <p className="text-muted-foreground text-xs">
          Edita la propiedad para reintentar o quitarlo.
        </p>
      </div>
    )
  }
  return (
    <VideoPlayer
      src={url}
      hlsSrc={media?.hlsUrl}
      poster={media?.posterUrl}
      posterVariants={media?.variants}
      title={title}
      aspectRatio={aspect}
    />
  )
}
