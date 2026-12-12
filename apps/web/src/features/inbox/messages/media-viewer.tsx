import { useMemo } from 'react'
import { Lightbox } from '@/components/ui/lightbox'
import type { ViewerItem } from './context'

/*
 * Visor de fotos y videos de la Bandeja: el mismo visor del resto del panel (zoom, flechas,
 * deslizar, teclado) con el reproductor propio. Los videos NO se cargan hasta llegar a ellos y
 * pulsar reproducir. Se descarga diferido (chunk aparte) desde `thread-provider.tsx`.
 */
export default function MediaViewer({
  items,
  index,
  onIndexChange,
  onClose,
}: {
  items: ViewerItem[]
  index: number
  onIndexChange: (i: number) => void
  onClose: () => void
}) {
  const { images, videos, thumbs } = useMemo(() => {
    const imgs = items.filter((i) => i.kind === 'image')
    return {
      images: imgs.map((i) => i.src),
      videos: items
        .filter((i) => i.kind === 'video')
        .map((v) => ({ src: v.src, poster: v.poster ?? null, aspect: v.aspect ?? null })),
      thumbs: Object.fromEntries(imgs.map((i) => [i.src, i.thumb ?? null])),
    }
  }, [items])
  return (
    <Lightbox
      images={images}
      videos={videos}
      thumbs={thumbs}
      title="Multimedia de la conversación"
      open
      onOpenChange={(o) => !o && onClose()}
      index={index}
      onIndexChange={onIndexChange}
    />
  )
}
