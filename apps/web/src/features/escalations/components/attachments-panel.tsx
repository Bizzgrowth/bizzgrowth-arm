import {
  ESCALATION_ATTACHMENT_MAX_BYTES,
  ESCALATION_ATTACHMENT_MIME_TYPES,
  type EscalationAttachment,
} from '@inmobiliaria/contracts'
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Trash2,
} from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { useState } from 'react'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { FileDropzone } from '@/components/shared/file-dropzone'
import { formatBytes, formatRelative } from '@/components/shared/formatters'
import { RowActionsMenu } from '@/components/shared/row-actions-menu'
import { ActionContextMenu, tidyEntries } from '@/components/ui/action-menu'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { toast } from '@/lib/toast'
import { listItem, spring } from '@/motion/presets'

const isImage = (a: EscalationAttachment) => a.mimeType?.startsWith('image/') ?? false
const fileName = (url: string) => decodeURIComponent(url.split('/').pop() ?? 'archivo')

/**
 * Adjuntos de la escalación (bug E-1 de v1: no se podían subir ni ver). Imágenes con vista
 * previa y visor con navegación por teclado; PDF se abre en otra pestaña.
 */
export function AttachmentsPanel({
  attachments,
  canManage,
  uploading,
  onUpload,
  onRemove,
}: {
  attachments: EscalationAttachment[]
  canManage: boolean
  uploading: boolean
  onUpload: (file: File) => void
  onRemove: (id: string) => void
}) {
  const images = attachments.filter(isImage)
  const [viewer, setViewer] = useState<number | null>(null)
  const [toDelete, setToDelete] = useState<EscalationAttachment | null>(null)
  const current = viewer === null ? null : images[viewer]

  const move = (delta: number) =>
    setViewer((v) => (v === null ? v : (v + delta + images.length) % images.length))

  return (
    <div className="grid gap-4">
      {canManage && (
        <FileDropzone
          accept={ESCALATION_ATTACHMENT_MIME_TYPES}
          maxBytes={ESCALATION_ATTACHMENT_MAX_BYTES}
          multiple
          busy={uploading}
          onFiles={(files) => {
            for (const f of files) onUpload(f)
          }}
          onReject={(msg) => toast.error(msg)}
          title="Arrastra fotos o PDF del problema"
          hint="JPG, PNG, WEBP o PDF · máximo 10 MB"
          className="py-6"
        />
      )}

      {attachments.length === 0 ? (
        <p className="text-muted-foreground text-sm">Aún no hay adjuntos.</p>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <AnimatePresence initial={false} mode="popLayout">
            {attachments.map((a) => {
              const imgIndex = images.indexOf(a)
              const entries = tidyEntries([
                isImage(a)
                  ? {
                      type: 'item',
                      id: 'view',
                      icon: <Eye />,
                      label: 'Ver imagen',
                      onSelect: () => setViewer(imgIndex),
                    }
                  : {
                      type: 'item',
                      id: 'open',
                      icon: <ExternalLink />,
                      label: 'Abrir archivo',
                      render: (content) => (
                        <a href={a.fileUrl} target="_blank" rel="noreferrer">
                          {content}
                        </a>
                      ),
                    },
                {
                  type: 'item',
                  id: 'download',
                  icon: <Download />,
                  label: 'Descargar',
                  render: (content) => (
                    <a href={a.fileUrl} target="_blank" rel="noreferrer" download>
                      {content}
                    </a>
                  ),
                },
                canManage && { type: 'separator', id: 'sep-delete' },
                canManage && {
                  type: 'item',
                  id: 'delete',
                  icon: <Trash2 />,
                  label: 'Eliminar',
                  destructive: true,
                  onSelect: () => setToDelete(a),
                },
              ])
              return (
                <ActionContextMenu key={a.id} entries={entries}>
                  <m.li
                    layout
                    variants={listItem}
                    initial="hidden"
                    animate="visible"
                    exit="exit"
                    transition={{ layout: spring.layout }}
                    className="group relative overflow-hidden rounded-xl border bg-muted/40"
                  >
                    {isImage(a) ? (
                      <button
                        type="button"
                        onClick={() => setViewer(imgIndex)}
                        className="block aspect-[4/3] w-full overflow-hidden outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40"
                        aria-label={`Ver imagen ${fileName(a.fileUrl)}`}
                      >
                        <img
                          src={a.fileUrl}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          className="size-full object-cover transition-transform duration-500 ease-(--ease-out-expo) group-hover:scale-105"
                        />
                      </button>
                    ) : (
                      <a
                        href={a.fileUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="flex aspect-[4/3] flex-col items-center justify-center gap-2 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/40"
                      >
                        <FileText className="size-8" aria-hidden="true" />
                        <span className="max-w-[90%] truncate text-xs">{fileName(a.fileUrl)}</span>
                      </a>
                    )}
                    <div className="flex items-center justify-between gap-2 border-t bg-card px-2.5 py-1.5 text-[0.6875rem] text-muted-foreground">
                      <span className="truncate">
                        {formatBytes(a.sizeBytes)} · {formatRelative(a.createdAt)}
                      </span>
                      <RowActionsMenu
                        entries={entries}
                        label={`Acciones de ${fileName(a.fileUrl)}`}
                        className="-my-1.5 -mr-1.5 size-7"
                      />
                    </div>
                  </m.li>
                </ActionContextMenu>
              )
            })}
          </AnimatePresence>
        </ul>
      )}

      <Dialog
        open={current !== null && current !== undefined}
        onOpenChange={(o) => !o && setViewer(null)}
      >
        <DialogContent
          className="max-w-4xl gap-3 p-3 sm:p-4"
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') move(1)
            if (e.key === 'ArrowLeft') move(-1)
          }}
        >
          <DialogTitle className="sr-only">Imagen adjunta</DialogTitle>
          <DialogDescription className="sr-only">
            Usa las flechas izquierda y derecha para navegar entre imágenes.
          </DialogDescription>
          {current && (
            <div className="relative overflow-hidden rounded-xl bg-black/90">
              <AnimatePresence mode="wait" initial={false}>
                <m.img
                  key={current.id}
                  src={current.fileUrl}
                  alt={`Adjunto ${fileName(current.fileUrl)}`}
                  initial={{ opacity: 0, scale: 0.98 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.2 }}
                  className="mx-auto max-h-[75dvh] w-auto object-contain"
                />
              </AnimatePresence>
              {images.length > 1 && (
                <>
                  <Button
                    size="icon"
                    variant="secondary"
                    className="absolute top-1/2 left-2 -translate-y-1/2 rounded-full opacity-90"
                    onClick={() => move(-1)}
                    aria-label="Imagen anterior"
                  >
                    <ChevronLeft />
                  </Button>
                  <Button
                    size="icon"
                    variant="secondary"
                    className="absolute top-1/2 right-2 -translate-y-1/2 rounded-full opacity-90"
                    onClick={() => move(1)}
                    aria-label="Imagen siguiente"
                  >
                    <ChevronRight />
                  </Button>
                </>
              )}
            </div>
          )}
          {current && (
            <div className="flex items-center justify-between gap-2 px-1 text-muted-foreground text-xs">
              <span>
                {(viewer ?? 0) + 1} de {images.length}
              </span>
              <Button variant="ghost" size="sm" asChild>
                <a href={current.fileUrl} target="_blank" rel="noreferrer" download>
                  <Download />
                  Descargar
                </a>
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={toDelete !== null}
        onOpenChange={(o) => !o && setToDelete(null)}
        title="¿Eliminar el adjunto?"
        description="El archivo se borrará de la escalación. Esta acción no se puede deshacer."
        confirmLabel="Eliminar"
        destructive
        onConfirm={() => {
          if (toDelete) onRemove(toDelete.id)
          setToDelete(null)
        }}
      />
    </div>
  )
}
