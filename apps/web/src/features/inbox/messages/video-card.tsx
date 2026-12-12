import type { Message, MessageMedia } from '@inmobiliaria/contracts'
import { Play, Video } from 'lucide-react'
import { useState } from 'react'
import { cn } from '@/lib/utils'
import { viewerItemOf } from './bubble-media'
import { useInboxSettings, useThreadActions } from './context'
import { clock, fileSize } from './format'

/*
 * Video de la Bandeja: NUNCA se descarga solo. Se ve una tarjeta con el póster liviano
 * (si las fotos se cargan solas), la duración y el peso; al tocar, se carga y reproduce en el
 * visor (con el reproductor propio). Si no hay visor (ficha del lead), se reproduce en línea.
 */
export function VideoCard({ msg, media }: { msg: Message; media: MessageMedia }) {
  const settings = useInboxSettings()
  const actions = useThreadActions()
  const [inline, setInline] = useState(false)
  const poster = settings.auto_load_images ? media.posterUrl : null
  const ratio = media.width && media.height ? media.width / media.height : 16 / 9
  const open = () => {
    const item = viewerItemOf(msg)
    if (actions && item) actions.openViewer([item], 0)
    else setInline(true)
  }
  if (inline) {
    return (
      // biome-ignore lint/a11y/useMediaCaption: video enviado por el cliente
      <video
        src={media.playUrl ?? media.url}
        poster={media.posterUrl ?? undefined}
        controls
        autoPlay
        playsInline
        className="w-[min(18rem,64vw)] rounded-xl bg-black"
      />
    )
  }
  const processing = media.status === 'processing' && !media.playUrl && media.mime !== 'video/mp4'
  return (
    <button
      type="button"
      onClick={open}
      disabled={processing}
      aria-label={`Reproducir video${media.durationMs ? ` de ${clock(media.durationMs / 1000)}` : ''}`}
      className={cn(
        'group relative block w-[min(18rem,64vw)] overflow-hidden rounded-xl bg-neutral-900 text-white outline-none focus-visible:ring-2 focus-visible:ring-ring/60',
      )}
      style={{ aspectRatio: String(Math.min(Math.max(ratio, 0.6), 1.8)) }}
    >
      {poster ? (
        <img
          src={poster}
          alt=""
          loading="lazy"
          decoding="async"
          className="absolute inset-0 size-full object-cover opacity-90"
        />
      ) : (
        <Video className="absolute inset-0 m-auto size-10 opacity-40" aria-hidden="true" />
      )}
      <span className="absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent" />
      <span className="absolute inset-0 m-auto grid size-14 place-items-center rounded-full bg-black/45 backdrop-blur-sm transition group-hover:scale-105 group-hover:bg-black/60">
        <Play className="ml-0.5 size-6 fill-white" aria-hidden="true" />
      </span>
      <span className="absolute inset-x-2 bottom-1.5 flex items-center justify-between text-[0.6875rem] font-medium tabular-nums">
        <span className="flex items-center gap-1">
          <Video className="size-3.5" aria-hidden="true" />
          {media.durationMs ? clock(media.durationMs / 1000) : 'Video'}
        </span>
        <span>{processing ? 'Preparando…' : fileSize(media.size)}</span>
      </span>
    </button>
  )
}
