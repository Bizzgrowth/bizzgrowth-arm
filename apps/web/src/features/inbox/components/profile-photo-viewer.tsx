import { Lightbox } from '@/components/ui/lightbox'

/*
 * Visor de la foto de perfil del contacto: el mismo visor de fotos del panel (zoom desde
 * la foto, Esc / clic fuera / × para cerrar, diálogo accesible con título). Chunk aparte: solo se
 * descarga al abrirlo.
 */
export default function ProfilePhotoViewer({
  src,
  thumb,
  name,
  onClose,
  getOriginRect,
}: {
  src: string
  thumb: string | null
  name: string
  onClose: () => void
  getOriginRect: () => DOMRect | null
}) {
  return (
    <Lightbox
      images={[src]}
      thumbs={thumb ? { [src]: thumb } : undefined}
      title={`Foto de perfil de ${name}`}
      open
      onOpenChange={(o) => !o && onClose()}
      index={0}
      onIndexChange={() => {}}
      getOriginRect={getOriginRect}
    />
  )
}
