import type { ImageVariant } from '@/lib/responsive-image'

export interface VideoPlayerProps {
  /** MP4 (respaldo y descargas). */
  src: string
  /** Playlist HLS (video adaptativo 360–1080p); si falta, se reproduce el MP4. */
  hlsSrc?: string | null
  /** Póster (cuadro representativo) mientras no se reproduce. */
  poster?: string | null
  /** Versiones por ancho del póster: se baja la del tamaño del reproductor. */
  posterVariants?: readonly ImageVariant[]
  /** `sizes` del póster (por defecto, media pantalla en escritorio y ancho completo en móvil). */
  posterSizes?: string
  /** Nombre accesible ("Recorrido de la sala"). */
  title: string
  autoPlay?: boolean
  className?: string
  /** Ancho / alto para reservar el espacio sin saltos (por defecto 16:9). */
  aspectRatio?: number
  /** Ocupa el contenedor (visor) en lugar de fijar la proporción. */
  fill?: boolean
  onPlay?: () => void
}
