import { TriangleAlert, X } from 'lucide-react'
import { Dialog as DialogPrimitive } from 'radix-ui'
import {
  type ComponentProps,
  createContext,
  type FormEvent,
  useContext,
  useEffect,
  useState,
} from 'react'
import { cn } from '@/lib/utils'

/** Permite al contenido marcar "hubo cambios" (modo `dirty="auto"`). */
const DirtyContext = createContext<(() => void) | null>(null)

/** Marca el diálogo como modificado al escribir/cambiar cualquier campo dentro del contenido. */
export function useMarkDirtyOnInput() {
  const mark = useContext(DirtyContext)
  return mark ? { onInputCapture: mark, onChangeCapture: (_e: FormEvent) => mark() } : {}
}

export interface DialogProps extends ComponentProps<typeof DialogPrimitive.Root> {
  /**
   * Cambios sin guardar: cerrar (clic fuera, Escape, botón ×, "Cancelar") pide confirmación antes
   * de descartarlos. `true/false` lo decide el formulario (p. ej. `formState.isDirty`); `'auto'`
   * lo detecta solo (se escribió o cambió algún campo desde que se abrió).
   */
  dirty?: boolean | 'auto'
}

/**
 * Diálogo modal. Se cierra con clic en el fondo, Escape y el botón ×; si hay cambios sin guardar
 * (`dirty`), primero pregunta "¿Descartar los cambios?" (todo cierre pasa por `onOpenChange`).
 */
export function Dialog({ dirty = false, onOpenChange, open, children, ...props }: DialogProps) {
  const [confirming, setConfirming] = useState(false)
  const [touched, setTouched] = useState(false)
  // Cada apertura empieza "limpia" (modo auto).
  useEffect(() => {
    if (open) setTouched(false)
  }, [open])
  const isDirty = dirty === 'auto' ? touched : dirty
  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(next) => {
        if (!next && isDirty) {
          setConfirming(true)
          return
        }
        onOpenChange?.(next)
      }}
      {...props}
    >
      <DirtyContext.Provider value={dirty === 'auto' ? () => setTouched(true) : null}>
        {children}
      </DirtyContext.Provider>
      <DiscardChangesDialog
        open={confirming}
        onKeepEditing={() => setConfirming(false)}
        onDiscard={() => {
          setConfirming(false)
          onOpenChange?.(false)
        }}
      />
    </DialogPrimitive.Root>
  )
}

/** Confirmación de "descartar cambios" (se apila sobre el diálogo con el formulario). */
export function DiscardChangesDialog({
  open,
  onKeepEditing,
  onDiscard,
}: {
  open: boolean
  onKeepEditing: () => void
  onDiscard: () => void
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={(o) => !o && onKeepEditing()}>
      <DialogPrimitive.Portal>
        <DialogOverlay className="z-[60] bg-overlay/40" />
        <DialogPrimitive.Content
          data-slot="discard-dialog"
          role="alertdialog"
          className="anim-dialog fixed top-1/2 left-1/2 z-[60] grid w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 gap-4 rounded-2xl border bg-popover p-5 text-popover-foreground shadow-xl outline-none"
        >
          <div className="flex gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-warning/15 text-warning-foreground dark:text-warning">
              <TriangleAlert className="size-4.5" aria-hidden="true" />
            </span>
            <div className="grid gap-1">
              <DialogPrimitive.Title className="font-display font-semibold">
                ¿Descartar los cambios?
              </DialogPrimitive.Title>
              <DialogPrimitive.Description className="text-muted-foreground text-sm">
                Tienes cambios sin guardar. Si cierras ahora, se perderán.
              </DialogPrimitive.Description>
            </div>
          </div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={onKeepEditing}
              // biome-ignore lint/a11y/noAutofocus: la opción segura recibe el foco
              autoFocus
              className="inline-flex h-9 items-center justify-center rounded-lg border border-input bg-card px-4 font-medium text-sm shadow-xs transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40"
            >
              Seguir editando
            </button>
            <button
              type="button"
              onClick={onDiscard}
              className="inline-flex h-9 items-center justify-center rounded-lg bg-destructive px-4 font-medium text-destructive-foreground text-sm shadow-sm transition-colors hover:bg-destructive/90 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-destructive/40"
            >
              Descartar
            </button>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
export const DialogTrigger = DialogPrimitive.Trigger
export const DialogPortal = DialogPrimitive.Portal
export const DialogClose = DialogPrimitive.Close

export function DialogOverlay({
  className,
  ...props
}: ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        'anim-overlay fixed inset-0 z-50 bg-overlay backdrop-blur-[3px] backdrop-saturate-[1.1]',
        className,
      )}
      {...props}
    />
  )
}

export function DialogContent({
  className,
  children,
  showClose = true,
  ...props
}: ComponentProps<typeof DialogPrimitive.Content> & { showClose?: boolean }) {
  const dirtyHandlers = useMarkDirtyOnInput()
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        {...dirtyHandlers}
        className={cn(
          'anim-dialog fixed top-1/2 left-1/2 z-50 grid max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 gap-4 overflow-y-auto',
          'rounded-2xl border bg-popover p-6 text-popover-foreground shadow-xl outline-none',
          className,
        )}
        {...props}
      >
        {children}
        {showClose && (
          <DialogPrimitive.Close
            className="absolute top-4 right-4 flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
            aria-label="Cerrar"
          >
            <X className="size-4" />
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  )
}

export function DialogHeader({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('grid gap-1.5 pr-8 text-left', className)} {...props} />
}

export function DialogFooter({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      className={cn('flex flex-col-reverse gap-2 sm:flex-row sm:justify-end', className)}
      {...props}
    />
  )
}

export function DialogTitle({ className, ...props }: ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      className={cn('font-display font-semibold text-lg leading-tight', className)}
      {...props}
    />
  )
}

export function DialogDescription({
  className,
  ...props
}: ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      className={cn('text-muted-foreground text-sm', className)}
      {...props}
    />
  )
}
