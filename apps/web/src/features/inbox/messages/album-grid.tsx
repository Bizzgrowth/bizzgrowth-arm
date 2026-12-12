import type { Message } from '@inmobiliaria/contracts'
import { Play } from 'lucide-react'
import { cn } from '@/lib/utils'
import { viewerItemOf } from './bubble-media'
import { useInboxSettings, useThreadActions, type ViewerItem } from './context'
import { clock, displayImageUrl } from './format'

/*
 * Álbum (como WhatsApp): cuadrícula 2×2; si hay más de 4, la cuarta lleva «+N». Al tocar
 * cualquiera se abre el visor con TODAS (fotos y videos) y se navega entre ellas; los videos solo
 * se cargan cuando se llega a ellos y se pulsa reproducir. El pie de foto común es el del primero.
 */
export function AlbumGrid({ items, mine }: { items: Message[]; mine: boolean }) {
  const actions = useThreadActions()
  const settings = useInboxSettings()
  const shown = items.slice(0, 4)
  const extra = items.length - shown.length
  const viewer = items.map(viewerItemOf).filter((v): v is ViewerItem => v !== null)
  const caption = items[0]?.media?.caption
  return (
    <div className="grid gap-1.5" data-testid="album-grid">
      <div className="grid w-[min(18rem,64vw)] grid-cols-2 gap-1 overflow-hidden rounded-xl">
        {shown.map((m, i) => {
          const media = m.media
          const video = m.kind === 'video'
          const src = media
            ? video
              ? settings.auto_load_images
                ? media.posterUrl
                : null
              : settings.auto_load_images
                ? displayImageUrl(media, 'thumb')
                : null
            : null
          const last = i === shown.length - 1 && extra > 0
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => {
                const at = viewer.findIndex((v) => v.src === viewerItemOf(m)?.src)
                actions?.openViewer(viewer, Math.max(0, at))
              }}
              aria-label={
                last
                  ? `Ver ${extra + 1} fotos y videos más`
                  : video
                    ? 'Reproducir video'
                    : 'Ampliar foto'
              }
              className="group relative aspect-square overflow-hidden bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
            >
              {src ? (
                <img
                  src={src}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  className="size-full object-cover transition duration-300 group-hover:scale-105"
                />
              ) : (
                <span className="absolute inset-0 grid place-items-center text-muted-foreground text-xs">
                  {video ? 'Video' : 'Foto'}
                </span>
              )}
              {video && !last && (
                <span className="absolute inset-0 grid place-items-center">
                  <span className="grid size-10 place-items-center rounded-full bg-black/50 text-white backdrop-blur-sm">
                    <Play className="ml-0.5 size-4 fill-white" aria-hidden="true" />
                  </span>
                  {media?.durationMs ? (
                    <span className="absolute bottom-1 left-1.5 font-medium text-[0.6875rem] text-white tabular-nums drop-shadow">
                      {clock(media.durationMs / 1000)}
                    </span>
                  ) : null}
                </span>
              )}
              {last && (
                <span className="absolute inset-0 grid place-items-center bg-black/55 font-display font-semibold text-2xl text-white">
                  +{extra}
                </span>
              )}
            </button>
          )
        })}
      </div>
      {caption && (
        <p
          className={cn(
            'whitespace-pre-wrap break-words text-sm',
            mine && 'text-primary-foreground',
          )}
        >
          {caption}
        </p>
      )}
    </div>
  )
}
