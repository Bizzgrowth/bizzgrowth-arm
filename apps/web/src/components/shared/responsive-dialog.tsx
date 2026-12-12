import { type ReactNode, useEffect, useState, useSyncExternalStore } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DiscardChangesDialog,
} from '@/components/ui/dialog'
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer'
import { cn } from '@/lib/utils'

const MOBILE_QUERY = '(max-width: 639px)'

function subscribe(cb: () => void) {
  if (typeof window === 'undefined' || !window.matchMedia) return () => {}
  const mql = window.matchMedia(MOBILE_QUERY)
  mql.addEventListener('change', cb)
  return () => mql.removeEventListener('change', cb)
}
const getSnapshot = () =>
  typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(MOBILE_QUERY).matches

/** `true` en pantallas < 640 px (se actualiza al rotar o redimensionar). */
export function useIsMobile(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, () => false)
}

/**
 * Diálogo adaptable: `Dialog` centrado en escritorio y `Drawer` (vaul) inferior en móvil,
 * para que el teclado virtual no empuje el contenido fuera de la pantalla (bug A-2 de v1).
 */
export function ResponsiveDialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  className,
  dirty = false,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  description?: ReactNode
  children: ReactNode
  footer?: ReactNode
  className?: string
  /**
   * Cambios sin guardar: cerrar (fondo, Escape, arrastre) pide confirmación. `'auto'` lo detecta
   * al escribir o cambiar cualquier campo.
   */
  dirty?: boolean | 'auto'
}) {
  const mobile = useIsMobile()
  const [confirming, setConfirming] = useState(false)
  const [touched, setTouched] = useState(false)
  useEffect(() => {
    if (open) setTouched(false)
  }, [open])
  if (mobile) {
    const isDirty = dirty === 'auto' ? touched : dirty
    const askToClose = (e: Event) => {
      if (!isDirty) return
      e.preventDefault()
      setConfirming(true)
    }
    return (
      <Drawer
        open={open}
        onOpenChange={onOpenChange}
        dismissible={!isDirty}
        repositionInputs={false}
      >
        <DrawerContent
          className={cn('max-h-[92dvh]', className)}
          onPointerDownOutside={askToClose}
          onEscapeKeyDown={askToClose}
          onInputCapture={dirty === 'auto' ? () => setTouched(true) : undefined}
          onChangeCapture={dirty === 'auto' ? () => setTouched(true) : undefined}
        >
          <DrawerHeader>
            <DrawerTitle>{title}</DrawerTitle>
            {description ? (
              <DrawerDescription>{description}</DrawerDescription>
            ) : (
              <DrawerDescription className="sr-only">{title}</DrawerDescription>
            )}
          </DrawerHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-2">{children}</div>
          {footer && <DrawerFooter>{footer}</DrawerFooter>}
        </DrawerContent>
        <DiscardChangesDialog
          open={confirming}
          onKeepEditing={() => setConfirming(false)}
          onDiscard={() => {
            setConfirming(false)
            onOpenChange(false)
          }}
        />
      </Drawer>
    )
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange} dirty={dirty}>
      <DialogContent className={className}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? (
            <DialogDescription>{description}</DialogDescription>
          ) : (
            <DialogDescription className="sr-only">{title}</DialogDescription>
          )}
        </DialogHeader>
        {children}
        {footer && <DialogFooter>{footer}</DialogFooter>}
      </DialogContent>
    </Dialog>
  )
}
