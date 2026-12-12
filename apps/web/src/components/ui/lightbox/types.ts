import type { ImageVariant } from '@/lib/responsive-image'

/** Video del visor (va después de las fotos). */
export interface LightboxVideo {
  src: string
  /** Playlist HLS (video adaptativo); sin ella, el MP4 de `src`. */
  hls?: string | null
  poster?: string | null
  /** Versiones por ancho del póster. */
  posterVariants?: readonly ImageVariant[]
  /** Ancho / alto (por defecto 16:9). */
  aspect?: number | null
}

export interface LightboxProps {
  images: string[]
  /** Videos (se recorren después de las fotos, con el reproductor propio). */
  videos?: LightboxVideo[]
  /** Miniaturas livianas por URL de foto (tira inferior). */
  thumbs?: Record<string, string | null | undefined>
  /** Versiones por ancho por URL de foto: el visor baja solo la del tamaño en pantalla. */
  variants?: Record<string, readonly ImageVariant[] | undefined>
  title: string
  /** Aviso corto por URL de foto junto al contador (p. ej. «Foto editada con IA»). */
  notices?: Record<string, string | undefined>
  open: boolean
  onOpenChange: (open: boolean) => void
  index: number
  onIndexChange: (i: number) => void
  /** Rectángulo de la miniatura de la foto `i` (zoom de entrada/salida). `null` = fundido. */
  getOriginRect?: (i: number) => DOMRect | null
}
