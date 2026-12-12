import { EDITED_IMAGE_SIZE, IMAGE_SOURCE_MAX_SIDE, type ImageCrop } from '@inmobiliaria/contracts'

/*
 * Procesado de imágenes en el navegador para el editor (logo y avatar):
 *  - `prepareSource`: reduce el original a ≤ 2048 px, aplica la orientación EXIF y lo
 *    re-codifica (quita metadatos como el GPS). Los SVG se conservan tal cual (vectoriales).
 *  - `renderCrop`: genera el resultado final cuadrado a partir del original y del encuadre.
 * El encuadre está en porcentajes del original ROTADO (así lo entrega react-easy-crop), y puede
 * salirse de 0–100 cuando la imagen se aleja (márgenes transparentes).
 */

export type OutputKind = 'logo' | 'avatar'

/** Carga una imagen desde un Blob (sin problemas de CORS ni de canvas "contaminado"). */
export async function loadImage(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob)
  try {
    const img = new Image()
    img.decoding = 'async'
    img.src = url
    await img.decode()
    // Algunos SVG sin width/height decodifican con tamaño 0: se fuerza un lienzo razonable.
    if (!img.naturalWidth || !img.naturalHeight) {
      img.width = EDITED_IMAGE_SIZE
      img.height = EDITED_IMAGE_SIZE
    }
    return img
  } catch {
    throw new Error('No se pudo leer la imagen. Prueba con JPG, PNG o WebP.')
  } finally {
    URL.revokeObjectURL(url)
  }
}

const sizeOf = (img: HTMLImageElement) => ({
  w: img.naturalWidth || img.width,
  h: img.naturalHeight || img.height,
})

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality?: number) {
  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality))
}

/**
 * Codifica el lienzo prefiriendo WebP. Safari antiguo no codifica WebP (devuelve PNG): en ese
 * caso se usa PNG si hace falta transparencia y JPEG si no.
 */
async function encode(canvas: HTMLCanvasElement, needsAlpha: boolean): Promise<Blob> {
  const webp = await canvasToBlob(canvas, 'image/webp', 0.9)
  if (webp?.type === 'image/webp') return webp
  const fallback = needsAlpha
    ? await canvasToBlob(canvas, 'image/png')
    : await canvasToBlob(canvas, 'image/jpeg', 0.9)
  if (!fallback) throw new Error('El navegador no pudo generar la imagen')
  return fallback
}

/** Prepara el original para subirlo (y para el editor). */
export async function prepareSource(file: Blob): Promise<Blob> {
  if (file.type === 'image/svg+xml') return file
  const img = await loadImage(file)
  const { w, h } = sizeOf(img)
  const scale = Math.min(1, IMAGE_SOURCE_MAX_SIDE / Math.max(w, h))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(w * scale))
  canvas.height = Math.max(1, Math.round(h * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('El navegador no permite procesar imágenes')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  // PNG/WebP/GIF/AVIF pueden traer transparencia; JPEG nunca.
  return encode(canvas, file.type !== 'image/jpeg')
}

/** Tamaño del rectángulo que ocupa la imagen al rotarla. */
export function rotatedBox(w: number, h: number, rotation: number) {
  const rad = (rotation * Math.PI) / 180
  return {
    w: Math.abs(Math.cos(rad) * w) + Math.abs(Math.sin(rad) * h),
    h: Math.abs(Math.sin(rad) * w) + Math.abs(Math.cos(rad) * h),
  }
}

/** Dibuja el encuadre sobre un lienzo `size`×`size`. */
export function drawCrop(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  crop: ImageCrop,
  size: number,
) {
  const { w, h } = sizeOf(img)
  const box = rotatedBox(w, h, crop.rotation)
  const px = (crop.x / 100) * box.w
  const py = (crop.y / 100) * box.h
  const pw = (crop.width / 100) * box.w
  const ph = (crop.height / 100) * box.h
  ctx.save()
  ctx.clearRect(0, 0, size, size)
  ctx.imageSmoothingQuality = 'high'
  ctx.scale(size / pw, size / ph)
  ctx.translate(-px, -py)
  ctx.translate(box.w / 2, box.h / 2)
  ctx.rotate((crop.rotation * Math.PI) / 180)
  ctx.drawImage(img, -w / 2, -h / 2, w, h)
  ctx.restore()
}

/** Genera el archivo final (cuadrado de 512 px). El logo conserva la transparencia. */
export async function renderCrop(
  img: HTMLImageElement,
  crop: ImageCrop,
  kind: OutputKind,
): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = EDITED_IMAGE_SIZE
  canvas.height = EDITED_IMAGE_SIZE
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('El navegador no permite procesar imágenes')
  if (kind === 'avatar') {
    // El avatar siempre cubre el cuadro; un fondo neutro evita bordes negros en JPEG.
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, EDITED_IMAGE_SIZE, EDITED_IMAGE_SIZE)
    const tmp = document.createElement('canvas')
    tmp.width = EDITED_IMAGE_SIZE
    tmp.height = EDITED_IMAGE_SIZE
    const tctx = tmp.getContext('2d')
    if (!tctx) throw new Error('El navegador no permite procesar imágenes')
    drawCrop(tctx, img, crop, EDITED_IMAGE_SIZE)
    ctx.drawImage(tmp, 0, 0)
  } else {
    drawCrop(ctx, img, crop, EDITED_IMAGE_SIZE)
  }
  return encode(canvas, kind === 'logo')
}

/** Nombre de archivo con la extensión del tipo real. */
export function fileFromBlob(blob: Blob, base: string): File {
  const ext =
    { 'image/webp': 'webp', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/svg+xml': 'svg' }[
      blob.type
    ] ?? 'bin'
  return new File([blob], `${base}.${ext}`, { type: blob.type })
}
