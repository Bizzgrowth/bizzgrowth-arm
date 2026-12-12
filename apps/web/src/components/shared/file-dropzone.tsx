import { UploadCloud } from 'lucide-react'
import { type DragEvent, type ReactNode, useId, useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import { formatBytes } from './formatters'

/** Extensiones por tipo MIME: algunos navegadores reportan `File.type` vacío (p. ej. `.md`). */
const EXTENSIONS: Record<string, readonly string[]> = {
  'application/pdf': ['pdf'],
  'text/plain': ['txt'],
  'text/markdown': ['md', 'markdown'],
  'image/jpeg': ['jpg', 'jpeg'],
  'image/png': ['png'],
  'image/webp': ['webp'],
  'image/svg+xml': ['svg'],
}

function isAccepted(file: File, accept: readonly string[]): boolean {
  if (accept.length === 0 || accept.includes(file.type)) return true
  if (file.type) return false
  const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
  return accept.some((mime) => EXTENSIONS[mime]?.includes(ext))
}

/**
 * Zona para soltar o elegir archivos. Valida tipo MIME y tamaño en el cliente (la API valida
 * de nuevo con la firma real del archivo) y reporta el error en español.
 */
export function FileDropzone({
  accept,
  maxBytes,
  multiple = false,
  disabled = false,
  busy = false,
  onFiles,
  onReject,
  title = 'Arrastra un archivo o haz clic para elegirlo',
  hint,
  className,
  children,
}: {
  /** Tipos MIME permitidos. */
  accept: readonly string[]
  maxBytes: number
  multiple?: boolean
  disabled?: boolean
  busy?: boolean
  onFiles: (files: File[]) => void
  onReject?: (message: string) => void
  title?: ReactNode
  hint?: ReactNode
  className?: string
  children?: ReactNode
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const id = useId()
  const [dragging, setDragging] = useState(false)

  const handle = (list: FileList | null) => {
    if (!list || list.length === 0) return
    const files = Array.from(list)
    const accepted: File[] = []
    for (const f of files) {
      if (!isAccepted(f, accept)) {
        onReject?.(`"${f.name}" no tiene un formato permitido`)
        continue
      }
      if (f.size > maxBytes) {
        onReject?.(`"${f.name}" supera el máximo de ${formatBytes(maxBytes)}`)
        continue
      }
      accepted.push(f)
    }
    if (accepted.length > 0) onFiles(multiple ? accepted : accepted.slice(0, 1))
  }

  const onDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault()
    setDragging(false)
    if (disabled || busy) return
    handle(e.dataTransfer.files)
  }

  return (
    <label
      htmlFor={id}
      onDragOver={(e) => {
        e.preventDefault()
        if (!disabled && !busy) setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
      aria-disabled={disabled || undefined}
      aria-busy={busy || undefined}
      className={cn(
        'group relative flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed bg-muted/30 px-6 py-8 text-center',
        'transition-[border-color,background-color,scale] duration-200 ease-(--ease-out-expo)',
        'hover:border-primary/50 hover:bg-primary/5 focus-within:ring-[3px] focus-within:ring-ring/30',
        dragging && 'scale-[1.01] border-primary bg-primary/8',
        (disabled || busy) && 'pointer-events-none opacity-60',
        className,
      )}
    >
      <span
        className={cn(
          'flex size-11 items-center justify-center rounded-xl bg-card text-primary shadow-sm transition-transform duration-300 ease-(--ease-spring)',
          'group-hover:-translate-y-0.5',
          dragging && '-translate-y-1 scale-110',
          busy && 'animate-pulse',
        )}
      >
        <UploadCloud className="size-5" aria-hidden="true" />
      </span>
      <span className="font-medium text-sm">{busy ? 'Subiendo…' : title}</span>
      {hint && <span className="text-muted-foreground text-xs">{hint}</span>}
      {children}
      <input
        ref={inputRef}
        id={id}
        type="file"
        className="sr-only"
        accept={[
          ...accept,
          ...accept.flatMap((m) => (EXTENSIONS[m] ?? []).map((e) => `.${e}`)),
        ].join(',')}
        multiple={multiple}
        disabled={disabled || busy}
        onChange={(e) => {
          handle(e.target.files)
          e.target.value = ''
        }}
      />
    </label>
  )
}
