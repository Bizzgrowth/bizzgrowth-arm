import { Play } from 'lucide-react'
import { lazy, Suspense } from 'react'
import { cn } from '@/lib/utils'
import { VideoPoster } from './poster'
import type { VideoPlayerProps } from './types'

export type { VideoPlayerProps } from './types'

const Player = lazy(() => import('./video-player'))

/**
 * Reproductor de video del sistema de diseño (controles propios, ver `video-player.tsx`).
 * El código del reproductor se descarga al pintarse el primero; mientras, se muestra el póster
 * con el mismo tamaño (sin saltos de diseño).
 */
export function VideoPlayer(props: VideoPlayerProps) {
  return (
    <Suspense fallback={<VideoPlaceholder {...props} />}>
      <Player {...props} />
    </Suspense>
  )
}

function VideoPlaceholder({
  poster,
  posterVariants,
  posterSizes,
  title,
  className,
  aspectRatio = 16 / 9,
  fill,
}: VideoPlayerProps) {
  return (
    <div
      className={cn('relative overflow-hidden rounded-xl bg-black', className)}
      style={fill ? undefined : { aspectRatio: String(aspectRatio) }}
      aria-label={`Cargando reproductor: ${title}`}
      role="img"
    >
      <VideoPoster poster={poster} posterVariants={posterVariants} posterSizes={posterSizes} />
      <span className="absolute top-1/2 left-1/2 grid size-16 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-black/45 text-white ring-1 ring-white/25 backdrop-blur-md sm:size-[4.5rem]">
        <Play className="ml-1 size-7 fill-current sm:size-8" aria-hidden="true" />
      </span>
    </div>
  )
}
