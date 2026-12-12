import { FileText, Music, RotateCcw, Video, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { fileSize } from '../messages/format'
import type { PendingAttachment } from './use-attachments'

/*
 * Bandeja de adjuntos del compositor: miniatura o ícono, nombre y peso, pie de foto,
 * barra de progreso real, error con «Reintentar» y quitar. Se desplaza en horizontal en móvil.
 */
export function AttachmentTray({
  items,
  onCaption,
  onRemove,
  onRetry,
  captionAllowed,
}: {
  items: PendingAttachment[]
  onCaption: (id: string, caption: string) => void
  onRemove: (id: string) => void
  onRetry: (id: string) => void
  /** Twilio no admite pie de foto en documentos. */
  captionAllowed: (item: PendingAttachment) => boolean
}) {
  if (items.length === 0) return null
  return (
    <ul className="flex gap-2 overflow-x-auto pb-1" aria-label="Archivos por enviar">
      {items.map((item) => (
        <li
          key={item.id}
          className={cn(
            'relative grid w-56 shrink-0 gap-1.5 rounded-xl border bg-card p-2 shadow-xs',
            item.status === 'error' && 'border-destructive/60',
          )}
        >
          <div className="flex items-center gap-2">
            <span className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-lg bg-muted text-muted-foreground">
              {item.kind === 'image' && item.preview ? (
                <img src={item.preview} alt="" className="size-full object-cover" />
              ) : item.kind === 'video' ? (
                <Video className="size-5" aria-hidden="true" />
              ) : item.kind === 'audio' ? (
                <Music className="size-5" aria-hidden="true" />
              ) : (
                <FileText className="size-5" aria-hidden="true" />
              )}
            </span>
            <span className="grid min-w-0 flex-1">
              <span className="truncate font-medium text-sm" title={item.file.name}>
                {item.file.name}
              </span>
              <span className="text-[0.6875rem] text-muted-foreground">
                {fileSize(item.file.size)}
              </span>
            </span>
            <button
              type="button"
              onClick={() => onRemove(item.id)}
              aria-label={`Quitar ${item.file.name}`}
              className="grid size-7 shrink-0 place-items-center self-start rounded-full hover:bg-accent"
            >
              <X className="size-4" />
            </button>
          </div>
          {captionAllowed(item) && (
            <input
              value={item.caption}
              onChange={(e) => onCaption(item.id, e.target.value)}
              maxLength={1024}
              disabled={item.status === 'uploading'}
              placeholder="Añade un comentario…"
              aria-label={`Comentario de ${item.file.name}`}
              className="h-8 rounded-lg border bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            />
          )}
          {item.status === 'uploading' && (
            <div
              className="h-1.5 overflow-hidden rounded-full bg-muted"
              role="progressbar"
              aria-label={`Enviando ${item.file.name}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(item.progress * 100)}
            >
              <div
                className="h-full rounded-full bg-primary transition-all duration-200"
                style={{ width: `${Math.round(item.progress * 100)}%` }}
              />
            </div>
          )}
          {item.error && (
            <p
              className={cn(
                'flex items-center gap-2 text-xs',
                item.status === 'error' ? 'text-destructive' : 'text-muted-foreground',
              )}
            >
              <span className="min-w-0 flex-1">{item.error}</span>
              {item.status === 'error' && (
                <button
                  type="button"
                  onClick={() => onRetry(item.id)}
                  className="inline-flex shrink-0 items-center gap-1 font-medium text-primary hover:underline"
                >
                  <RotateCcw className="size-3" /> Reintentar
                </button>
              )}
            </p>
          )}
        </li>
      ))}
    </ul>
  )
}
