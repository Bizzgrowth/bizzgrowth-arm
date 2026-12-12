import {
  detectPropertyMedia,
  EDITABLE_IMAGE_MIME_TYPES,
  IMAGE_PICK_MAX_BYTES,
  type ImageCrop,
} from '@inmobiliaria/contracts'
import { Crop, ImageUp, Loader2, Pencil, Trash2 } from 'lucide-react'
import { lazy, type ReactNode, Suspense, useRef, useState } from 'react'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { fileFromBlob, type OutputKind, prepareSource, renderCrop } from '@/lib/image-processing'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'

const ImageEditorDialog = lazy(() => import('./image-editor-dialog'))

/** Imagen guardada: resultado, original (para reajustar) y encuadre aplicado. */
export interface EditableImageValue {
  url: string | null
  sourceUrl: string | null
  crop: ImageCrop | null
}

interface Session {
  source: Blob | null
  /** El original aún no está en el servidor: se sube junto con el resultado. */
  isNew: boolean
  crop: ImageCrop | null
}

const formatMb = (bytes: number) => `${Math.round(bytes / (1024 * 1024))} MB`

export interface EditableImageProps {
  kind: OutputKind
  value: EditableImageValue
  /** Texto alternativo de la imagen (p. ej. "Logo de Andina"). */
  alt: string
  /** Lo que se muestra sin imagen (iniciales). */
  fallback: ReactNode
  /** Sube el multipart `file` [+ `source`, `crop`]. Debe lanzar si falla. */
  onUpload: (form: FormData) => Promise<unknown>
  onRemove: () => Promise<unknown>
  canEdit: boolean
  /** Clases del contenedor (tamaño). */
  className?: string
  removing?: boolean
}

/**
 * Logo o avatar editable. Al pasar el mouse aparece "Editar" sobre la imagen (y un lápiz fijo
 * en la esquina para pantallas táctiles). Clic: sin imagen abre el selector; con imagen, un menú
 * con "Ajustar encuadre", "Subir otra imagen" y "Quitar". También acepta arrastrar y soltar.
 */
export function EditableImage({
  kind,
  value,
  alt,
  fallback,
  onUpload,
  onRemove,
  canEdit,
  className,
  removing = false,
}: EditableImageProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [session, setSession] = useState<Session | null>(null)
  const [editorOpen, setEditorOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [dragging, setDragging] = useState(false)
  const round = kind === 'avatar'
  const accept = [...EDITABLE_IMAGE_MIME_TYPES, ...(kind === 'logo' ? ['image/svg+xml'] : [])]
  const busy = saving || removing

  const openWith = async (load: () => Promise<Session>) => {
    setSession({ source: null, isNew: false, crop: null })
    setEditorOpen(true)
    try {
      setSession(await load())
    } catch (err) {
      setEditorOpen(false)
      setSession(null)
      toast.error(err instanceof Error ? err.message : 'No se pudo abrir la imagen')
    }
  }

  const pickFile = (file: File | undefined) => {
    if (!file) return
    if (!accept.includes(file.type)) {
      // HEIC/TIFF/BMP son fotos válidas para las propiedades, pero este editor recorta en
      // el navegador, que no sabe abrirlas (salvo Safari con HEIC).
      if (detectPropertyMedia(file.name, file.type)?.kind === 'image') {
        toast.error(
          'Este formato (HEIC, TIFF o BMP) no se puede recortar en el navegador. Guárdala como JPG o PNG y súbela de nuevo',
        )
        return
      }
      toast.error(
        kind === 'logo'
          ? 'Formato no permitido. Usa JPG, PNG, WebP, AVIF, GIF o SVG'
          : 'Formato no permitido. Usa JPG, PNG, WebP, AVIF o GIF',
      )
      return
    }
    if (file.size > IMAGE_PICK_MAX_BYTES) {
      toast.error(`La imagen supera ${formatMb(IMAGE_PICK_MAX_BYTES)}`)
      return
    }
    void openWith(async () => ({ source: await prepareSource(file), isNew: true, crop: null }))
  }

  const adjust = () => {
    const from = value.sourceUrl ?? value.url
    if (!from) return
    void openWith(async () => {
      const res = await fetch(from, { credentials: 'same-origin' }).catch(() => null)
      if (!res?.ok) {
        throw new Error(
          'No se pudo cargar la imagen actual. Sube la imagen de nuevo para ajustarla.',
        )
      }
      const blob = await res.blob()
      // Sin original guardado (imagen anterior al editor): se sube la actual como original.
      if (!value.sourceUrl) return { source: await prepareSource(blob), isNew: true, crop: null }
      return { source: blob, isNew: false, crop: value.crop }
    })
  }

  const save = async (crop: ImageCrop, img: HTMLImageElement) => {
    if (!session?.source) return
    setSaving(true)
    try {
      const out = await renderCrop(img, crop, kind)
      const form = new FormData()
      form.append('file', fileFromBlob(out, kind))
      if (session.isNew) form.append('source', fileFromBlob(session.source, `${kind}-original`))
      form.append('crop', JSON.stringify(crop))
      await onUpload(form)
      setEditorOpen(false)
      setSession(null)
    } catch {
      // El error ya lo muestra la mutación (toast); el editor queda abierto para reintentar.
    } finally {
      setSaving(false)
    }
  }

  const image = (
    <span
      className={cn(
        'relative flex size-full items-center justify-center overflow-hidden',
        round ? 'rounded-full' : 'rounded-2xl',
        !value.url && 'bg-muted/60',
      )}
    >
      {value.url ? (
        <img
          src={value.url}
          alt={alt}
          className={cn('size-full', round ? 'object-cover' : 'object-contain')}
          draggable={false}
        />
      ) : (
        fallback
      )}
      {busy && (
        <span className="absolute inset-0 flex items-center justify-center bg-background/70">
          <Loader2 className="size-5 animate-spin text-primary" aria-label="Guardando imagen" />
        </span>
      )}
    </span>
  )

  if (!canEdit) {
    return (
      <span
        className={cn(
          'relative inline-flex shrink-0 border bg-card shadow-xs',
          round ? 'rounded-full' : 'rounded-2xl',
          className,
        )}
      >
        {image}
      </span>
    )
  }

  // Dentro del botón la imagen (y las iniciales de respaldo) es decorativa: el nombre accesible
  // sale de un texto solo para lectores ("Editar logo"), no de un aria-label que no contenga
  // el texto visible (WCAG 2.5.3).
  const triggerImage = (
    <span aria-hidden="true" className="contents">
      {image}
    </span>
  )
  const triggerClass = cn(
    'group relative inline-flex shrink-0 border bg-card shadow-xs outline-none transition-[box-shadow,transform] duration-200',
    'hover:shadow-md focus-visible:ring-4 focus-visible:ring-ring/30 active:scale-[0.98]',
    round ? 'rounded-full' : 'rounded-2xl',
    dragging && 'ring-4 ring-primary/40',
    className,
  )
  const overlay = (
    <>
      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-0.5 bg-black/50 text-white opacity-0 backdrop-blur-[1px] transition-opacity duration-200',
          'group-hover:opacity-100 group-focus-visible:opacity-100 group-data-[state=open]:opacity-100',
          round ? 'rounded-full' : 'rounded-2xl',
        )}
      >
        <Pencil className="size-5" />
        <span className="font-medium text-[0.6875rem] tracking-wide">
          {value.url ? 'Editar' : 'Subir'}
        </span>
      </span>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -right-1 -bottom-1 flex size-7 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-md ring-2 ring-background transition-transform duration-200 group-hover:scale-110"
      >
        <Pencil className="size-3.5" />
      </span>
    </>
  )
  const dropHandlers = {
    onDragOver: (e: React.DragEvent) => {
      if (busy) return
      e.preventDefault()
      setDragging(true)
    },
    onDragLeave: () => setDragging(false),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault()
      setDragging(false)
      if (!busy) pickFile(e.dataTransfer.files?.[0])
    },
  }
  const label = kind === 'logo' ? 'logo' : 'foto de perfil'

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept={accept.join(',')}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          pickFile(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      {value.url ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            className={triggerClass}
            disabled={busy}
            aria-busy={busy || undefined}
            {...dropHandlers}
          >
            <span className="sr-only">{`Editar ${label}`}</span>
            {triggerImage}
            {overlay}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-52">
            <DropdownMenuItem onSelect={adjust}>
              <Crop />
              Ajustar encuadre
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => inputRef.current?.click()}>
              <ImageUp />
              Subir otra imagen
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => setConfirmRemove(true)}>
              <Trash2 />
              Quitar {label}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <button
          type="button"
          className={triggerClass}
          disabled={busy}
          aria-busy={busy || undefined}
          onClick={() => inputRef.current?.click()}
          {...dropHandlers}
        >
          <span className="sr-only">{`Subir ${label}`}</span>
          {triggerImage}
          {overlay}
        </button>
      )}

      {editorOpen && (
        <Suspense fallback={null}>
          <ImageEditorDialog
            open={editorOpen}
            onOpenChange={(o) => {
              setEditorOpen(o)
              if (!o) setSession(null)
            }}
            kind={kind}
            source={session?.source ?? null}
            initialCrop={session?.crop ?? null}
            saving={saving}
            onSave={save}
            onPickAnother={pickFile}
            accept={accept.join(',')}
          />
        </Suspense>
      )}

      <ConfirmDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title={`¿Quitar ${kind === 'logo' ? 'el logo' : 'tu foto de perfil'}?`}
        description="Se borrará la imagen y su original. Podrás subir otra cuando quieras."
        confirmLabel="Quitar"
        destructive
        loading={removing}
        onConfirm={() => {
          void onRemove().then(
            () => setConfirmRemove(false),
            () => undefined,
          )
        }}
      />
    </>
  )
}
