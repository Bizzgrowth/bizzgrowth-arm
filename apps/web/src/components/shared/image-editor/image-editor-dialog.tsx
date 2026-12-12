import type { ImageCrop } from '@inmobiliaria/contracts'
import { ImageUp, Maximize2, RotateCcw, RotateCw, Undo2, ZoomIn, ZoomOut } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Cropper, { type Area, type Point } from 'react-easy-crop'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Slider } from '@/components/ui/slider'
import { drawCrop, loadImage, type OutputKind, rotatedBox } from '@/lib/image-processing'
import { cn } from '@/lib/utils'

/*
 * Editor de imagen (logo y avatar): mover arrastrando, acercar/alejar (rueda, pellizco o
 * control), rotar, encajar y restablecer, con vista previa en los tamaños reales de la app.
 * Se carga de forma diferida (react-easy-crop solo se descarga al abrir el editor).
 */

export interface ImageEditorDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  kind: OutputKind
  /** Imagen original a encuadrar (null mientras se prepara). */
  source: Blob | null
  /** Encuadre guardado (para reajustar); null = encuadre inicial automático. */
  initialCrop: ImageCrop | null
  saving: boolean
  onSave: (crop: ImageCrop, img: HTMLImageElement) => void
  onPickAnother: (file: File) => void
  accept: string
}

const COPY: Record<OutputKind, { title: string; description: string }> = {
  logo: {
    title: 'Ajustar logo',
    description:
      'Arrastra para moverlo y usa la rueda o el control para acercar o alejar. Las zonas a cuadros quedan transparentes.',
  },
  avatar: {
    title: 'Ajustar foto de perfil',
    description: 'Arrastra para moverla y usa la rueda o el control para acercar o alejar.',
  },
}

const PREVIEWS: Record<OutputKind, { size: number; label: string; className: string }[]> = {
  logo: [
    { size: 88, label: 'Configuración', className: 'rounded-2xl' },
    { size: 48, label: 'Catálogo', className: 'rounded-xl' },
    { size: 32, label: 'Menú lateral', className: 'rounded-lg' },
  ],
  avatar: [
    { size: 88, label: 'Perfil', className: 'rounded-full' },
    { size: 40, label: 'Menú', className: 'rounded-full' },
    { size: 28, label: 'Listados', className: 'rounded-full' },
  ],
}

const MAX_ZOOM = 5
const normalizeAngle = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180

export default function ImageEditorDialog(props: ImageEditorDialogProps) {
  const { open, onOpenChange, kind, source } = props
  const copy = COPY[kind]
  // La URL temporal se crea y se libera en el mismo efecto: así sobrevive al doble montaje de
  // StrictMode (con useMemo, la limpieza la revocaba y el recorte quedaba sin imagen).
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!source) {
      setUrl(null)
      return
    }
    const next = URL.createObjectURL(source)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [source])

  return (
    <Dialog open={open} onOpenChange={(o) => !props.saving && onOpenChange(o)}>
      <DialogContent className="max-w-xl gap-5">
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>
        {source && url ? (
          // `key`: cada imagen nueva empieza con su propio estado de encuadre.
          <EditorBody key={url} {...props} source={source} url={url} />
        ) : (
          <div className="grid h-72 place-items-center rounded-xl bg-muted/50 sm:h-80">
            <span className="size-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
            <span className="sr-only">Preparando la imagen…</span>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

function EditorBody({
  kind,
  source,
  url,
  initialCrop,
  saving,
  onSave,
  onPickAnother,
  onOpenChange,
  accept,
}: ImageEditorDialogProps & { source: Blob; url: string }) {
  const [img, setImg] = useState<HTMLImageElement | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [position, setPosition] = useState<Point>({ x: 0, y: 0 })
  const [zoom, setZoom] = useState(1)
  const [rotation, setRotation] = useState(initialCrop?.rotation ?? 0)
  const [area, setArea] = useState<Area | null>(null)
  const [moving, setMoving] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const previewRefs = useRef<(HTMLCanvasElement | null)[]>([])
  const frame = useRef(0)
  const isLogo = kind === 'logo'

  useEffect(() => {
    let alive = true
    loadImage(source)
      .then((i) => alive && setImg(i))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)))
    return () => {
      alive = false
    }
  }, [source])

  /** Zoom con el que la imagen completa cabe en el cuadro (logos anchos o altos). */
  const fitZoom = useMemo(() => {
    if (!img) return 1
    const box = rotatedBox(img.naturalWidth || img.width, img.naturalHeight || img.height, rotation)
    return Math.min(1, box.w / box.h, box.h / box.w)
  }, [img, rotation])
  const minZoom = isLogo ? Math.min(fitZoom, 0.5) : 1

  // Logo nuevo: empieza mostrando la imagen completa.
  const startedFit = useRef(false)
  useEffect(() => {
    if (img && isLogo && !initialCrop && !startedFit.current) {
      startedFit.current = true
      setZoom(fitZoom)
    }
  }, [img, isLogo, initialCrop, fitZoom])

  const drawPreviews = useCallback(
    (a: Area) => {
      if (!img) return
      cancelAnimationFrame(frame.current)
      frame.current = requestAnimationFrame(() => {
        const dpr = Math.min(window.devicePixelRatio || 1, 2)
        PREVIEWS[kind].forEach((p, i) => {
          const canvas = previewRefs.current[i]
          const ctx = canvas?.getContext('2d')
          if (!canvas || !ctx) return
          const px = Math.round(p.size * dpr)
          if (canvas.width !== px) {
            canvas.width = px
            canvas.height = px
          }
          drawCrop(ctx, img, { ...a, rotation }, px)
        })
      })
    },
    [img, kind, rotation],
  )
  useEffect(() => () => cancelAnimationFrame(frame.current), [])
  useEffect(() => {
    if (area) drawPreviews(area)
  }, [area, drawPreviews])

  const reset = () => {
    setPosition({ x: 0, y: 0 })
    setRotation(0)
    setZoom(isLogo ? fitZoom : 1)
  }
  const fit = () => {
    setPosition({ x: 0, y: 0 })
    setZoom(fitZoom)
  }

  if (error) {
    return (
      <div className="grid gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">
        <p>{error}</p>
        <div>
          <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Cerrar
          </Button>
        </div>
      </div>
    )
  }

  return (
    <>
      <div
        className={cn(
          'relative h-72 overflow-hidden rounded-xl sm:h-80',
          isLogo ? 'bg-checker' : 'bg-neutral-900',
        )}
      >
        {img ? (
          <Cropper
            image={url}
            crop={position}
            zoom={zoom}
            rotation={rotation}
            aspect={1}
            minZoom={minZoom}
            maxZoom={MAX_ZOOM}
            zoomSpeed={0.15}
            cropShape={isLogo ? 'rect' : 'round'}
            showGrid={moving}
            restrictPosition={!isLogo}
            objectFit="contain"
            initialCroppedAreaPercentages={initialCrop ?? undefined}
            onCropChange={setPosition}
            onZoomChange={setZoom}
            onRotationChange={(r) => setRotation(normalizeAngle(r))}
            onCropAreaChange={(a) => drawPreviews(a)}
            onCropComplete={(a) => setArea(a)}
            onInteractionStart={() => setMoving(true)}
            onInteractionEnd={() => setMoving(false)}
            classes={{
              containerClassName: 'cursor-grab active:cursor-grabbing',
              cropAreaClassName: cn(
                '!border-2 !border-white/90 !shadow-[0_0_0_9999px_rgb(0_0_0/0.55)]',
                isLogo ? 'rounded-lg' : '',
              ),
            }}
          />
        ) : (
          <div className="grid h-full place-items-center">
            <span className="size-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
            <span className="sr-only">Cargando la imagen…</span>
          </div>
        )}
      </div>

      <div className="grid gap-4">
        <div className="flex items-center gap-3">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Alejar"
            onClick={() => setZoom((z) => Math.max(minZoom, +(z - 0.1).toFixed(2)))}
          >
            <ZoomOut />
          </Button>
          <Slider
            aria-label="Zoom"
            min={minZoom}
            max={MAX_ZOOM}
            step={0.01}
            value={[zoom]}
            onValueChange={([z]) => z !== undefined && setZoom(z)}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Acercar"
            onClick={() => setZoom((z) => Math.min(MAX_ZOOM, +(z + 0.1).toFixed(2)))}
          >
            <ZoomIn />
          </Button>
          <span className="w-12 text-right text-muted-foreground text-xs tabular-nums">
            {Math.round(zoom * 100)}%
          </span>
        </div>
        <div className="flex items-center gap-3">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Girar 90° a la izquierda"
            onClick={() => setRotation((r) => normalizeAngle(r - 90))}
          >
            <RotateCcw />
          </Button>
          <Slider
            aria-label="Rotación"
            min={-180}
            max={180}
            step={1}
            value={[rotation]}
            onValueChange={([r]) => r !== undefined && setRotation(r)}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Girar 90° a la derecha"
            onClick={() => setRotation((r) => normalizeAngle(r + 90))}
          >
            <RotateCw />
          </Button>
          <span className="w-12 text-right text-muted-foreground text-xs tabular-nums">
            {Math.round(rotation)}°
          </span>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex items-end gap-4">
            {PREVIEWS[kind].map((p, i) => (
              <figure key={p.label} className="grid justify-items-center gap-1.5">
                <canvas
                  ref={(el) => {
                    previewRefs.current[i] = el
                  }}
                  style={{ width: p.size, height: p.size }}
                  className={cn(
                    'border shadow-xs',
                    isLogo ? 'bg-checker' : 'bg-muted',
                    p.className,
                  )}
                  role="img"
                  aria-label={`Vista previa: ${p.label}`}
                />
                <figcaption className="text-[0.6875rem] text-muted-foreground">
                  {p.label}
                </figcaption>
              </figure>
            ))}
          </div>
          <div className="flex gap-1">
            {isLogo && (
              <Button type="button" variant="ghost" size="sm" onClick={fit}>
                <Maximize2 />
                Encajar
              </Button>
            )}
            <Button type="button" variant="ghost" size="sm" onClick={reset}>
              <Undo2 />
              Restablecer
            </Button>
          </div>
        </div>
      </div>

      <DialogFooter className="sm:justify-between">
        <input
          ref={fileRef}
          type="file"
          accept={accept}
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) onPickAnother(f)
          }}
        />
        <Button
          type="button"
          variant="outline"
          onClick={() => fileRef.current?.click()}
          disabled={saving}
        >
          <ImageUp />
          Usar otra imagen
        </Button>
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <Button
            type="button"
            variant="ghost"
            onClick={() => onOpenChange(false)}
            disabled={saving}
          >
            Cancelar
          </Button>
          <Button
            type="button"
            loading={saving}
            disabled={!img || !area}
            onClick={() => img && area && onSave({ ...area, rotation }, img)}
          >
            Guardar
          </Button>
        </div>
      </DialogFooter>
    </>
  )
}
