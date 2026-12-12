import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from '@/components/ui/drawer'
import { SidebarFooter, SidebarHeader, SidebarNav } from './app-sidebar'

/** Navegación móvil: drawer lateral (vaul) con arrastre para cerrar. Misma estructura que el sidebar. */
export function MobileNav({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const close = () => onOpenChange(false)
  return (
    <Drawer open={open} onOpenChange={onOpenChange} direction="left">
      <DrawerContent className="bg-sidebar">
        <DrawerTitle className="sr-only">Menú principal</DrawerTitle>
        <DrawerDescription className="sr-only">
          Navega entre los módulos de la plataforma
        </DrawerDescription>
        <SidebarHeader />
        <div className="flex-1 overflow-y-auto px-3 pt-3 pb-4">
          <SidebarNav idPrefix="mobile" onNavigate={close} />
        </div>
        <SidebarFooter onNavigate={close} />
      </DrawerContent>
    </Drawer>
  )
}
