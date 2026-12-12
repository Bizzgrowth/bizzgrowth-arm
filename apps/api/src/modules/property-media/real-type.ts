import {
  type MediaKind,
  PROPERTY_IMAGE_FORMATS_LABEL,
  PROPERTY_VIDEO_FORMATS_LABEL,
  sniffImageMime,
  unsupportedImageFormat,
} from '@inmobiliaria/contracts'
import { matchesSignature } from '../../integrations/storage'

/*
 * Tipo REAL de un archivo subido. El tipo y la extensión que manda el navegador solo
 * sirven para filtrar antes de recibir los bytes (tamaño máximo, foto o video); al registrar
 * manda la FIRMA del contenido:
 *  - Foto: el MIME que se guarda es el de la firma (una PNG llamada `.jpg` se procesa como PNG;
 *    un HTML/ZIP/PDF/ejecutable llamado `.jpg` se rechaza). Formatos reconocidos pero no
 *    admitidos (JPEG XL, PSD, RAW) → mensaje que lo dice.
 *  - Video: la firma debe ser de un contenedor de video del tipo declarado y NO de una foto.
 */

/** Antes de recibir los bytes (tipo/extensión que no es foto ni video admitido). */
export const UNSUPPORTED_TYPE_MESSAGE = `Tipo de archivo no permitido. Fotos: ${PROPERTY_IMAGE_FORMATS_LABEL}. Videos: ${PROPERTY_VIDEO_FORMATS_LABEL}`

export type RealType = { ok: true; mime: string } | { ok: false; message: string }

const NOT_A_PHOTO = `El archivo no es una foto válida: su contenido no corresponde a ningún formato admitido (${PROPERTY_IMAGE_FORMATS_LABEL})`

export function realMediaType(head: Uint8Array, kind: MediaKind, declared: string): RealType {
  const image = sniffImageMime(head)
  if (kind === 'image') {
    if (image) return { ok: true, mime: image }
    const known = unsupportedImageFormat(head)
    return {
      ok: false,
      message: known
        ? `El formato ${known} no es compatible. Expórtala como ${PROPERTY_IMAGE_FORMATS_LABEL}`
        : NOT_A_PHOTO,
    }
  }
  if (image || !matchesSignature(head, declared)) {
    return { ok: false, message: 'El contenido del archivo no corresponde a un video válido' }
  }
  return { ok: true, mime: declared }
}
