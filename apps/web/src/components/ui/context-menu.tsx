import { Check, ChevronRight } from 'lucide-react'
import { ContextMenu as ContextMenuPrimitive } from 'radix-ui'
import {
  type ComponentProps,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  useRef,
} from 'react'
import { cn } from '@/lib/utils'
import {
  menuContentClasses,
  menuIndicatorClasses,
  menuItemClasses,
  menuItemDestructiveClasses,
  menuLabelClasses,
  menuSeparatorClasses,
  menuShortcutClasses,
} from './menu-styles'

/*
 * Menú contextual propio (clic derecho) sobre Radix Context Menu: reemplaza el del navegador
 * SOLO dentro de su disparador (fuera de él, el clic derecho sigue normal). Mismo aspecto que
 * `DropdownMenu` (clases de `menu-styles.ts`). Cómo usarlo: `docs/arquitectura/FRONTEND.md`
 * › «Menús de acciones».
 *
 * Además de lo que trae Radix (clic derecho en la posición del cursor, pulsación larga en
 * táctil, flechas/Escape dentro del menú), el disparador:
 * - abre con la tecla de menú o Mayús+F10 sobre el elemento enfocado (junto a él);
 * - respeta la selección de texto: si al hacer clic derecho hay texto seleccionado dentro,
 *   aparece el menú del navegador (Copiar, Buscar…).
 * Los clics normales no se tocan (Ctrl/Cmd+clic sigue abriendo en otra pestaña).
 */

/** Modal como el menú nativo: un clic fuera solo cierra (no activa lo que haya debajo). */
export const ContextMenu = ContextMenuPrimitive.Root
export const ContextMenuGroup = ContextMenuPrimitive.Group
export const ContextMenuRadioGroup = ContextMenuPrimitive.RadioGroup
export const ContextMenuSub = ContextMenuPrimitive.Sub

/** ¿Hay texto seleccionado dentro de `el`? */
function hasSelectionIn(el: Element): boolean {
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || !sel.toString().trim()) return false
  for (let i = 0; i < sel.rangeCount; i++) {
    if (sel.getRangeAt(i).intersectsNode(el)) return true
  }
  return false
}

/**
 * ¿El clic derecho cayó sobre un campo de texto? Ahí el menú del navegador (Pegar, Copiar, Corregir)
 * es lo que se espera, aunque el campo esté dentro de una tarjeta con menú propio.
 */
const onEditable = (e: { target: EventTarget }) =>
  e.target instanceof Element && !!e.target.closest('input, textarea, [contenteditable="true"]')

/** Tecla de menú (`ContextMenu`) o Mayús+F10: el atajo estándar del menú contextual. */
const isMenuKey = (e: KeyboardEvent) =>
  e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10' && !e.ctrlKey && !e.metaKey)

/**
 * ¿El evento nació DENTRO del disparador en el DOM? Los de un portal hijo en React (p. ej. el
 * contenido del menú «⋯» que vive dentro de la tarjeta) también suben hasta aquí y no deben
 * abrir este menú.
 */
const fromInside = (e: { currentTarget: Element; target: EventTarget }) =>
  e.target instanceof Node && e.currentTarget.contains(e.target)

/**
 * Radix abre el menú a la DERECHA del punto y solo lo voltea a la izquierda si allí cabe; en
 * pantallas angostas (390 px) no cabe a ningún lado y se salía. Se corre el punto (antes de que
 * Radix lo lea) para que el menú, abierto a la derecha, quede dentro con 8 px de margen.
 */
function fitPoint(e: { clientX: number }, menuWidth: number) {
  const pad = 8
  const room = window.innerWidth
  if (e.clientX + menuWidth + pad > room && e.clientX - menuWidth - pad < 0) {
    e.clientX = Math.max(pad, room - menuWidth - pad)
  }
}

/**
 * Tras una pulsación larga el menú aparece bajo el dedo: al LEVANTARLO, Radix activaría la opción
 * que quedó debajo (con el `pointerup` y con el `click` que algunos navegadores emiten). Como en
 * el menú nativo del móvil, ese levantar el dedo no elige nada (Radix respeta el preventDefault).
 */
const overMenu = (ev: Event) =>
  ev.target instanceof Element && !!ev.target.closest('[data-slot="context-menu-content"]')

function ignoreReleaseOverMenu() {
  const swallowClick = (ev: MouseEvent) => {
    if (overMenu(ev)) ev.preventDefault()
  }
  const onUp = (ev: PointerEvent) => {
    window.removeEventListener('pointerup', onUp, true)
    window.removeEventListener('pointercancel', onUp, true)
    if (overMenu(ev)) ev.preventDefault()
    // El `click` puede caer en el ítem aunque el `pointerup` vaya a la tarjeta (captura táctil).
    window.addEventListener('click', swallowClick, true)
    window.setTimeout(() => window.removeEventListener('click', swallowClick, true), 400)
  }
  window.addEventListener('pointerup', onUp, true)
  window.addEventListener('pointercancel', onUp, true)
}

/**
 * Disparadores anidados (una vía dentro de la tarjeta de su bandeja): el más interno se queda el
 * gesto y los de afuera lo ignoran; si no, la pulsación larga abría los dos menús a la vez.
 */
const claimed = new WeakSet<Event>()

export function ContextMenuTrigger({
  menuWidth = 224,
  onKeyDown,
  onPointerDown,
  onPointerDownCapture,
  onContextMenu,
  onContextMenuCapture,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.Trigger> & {
  /** Ancho del contenido en px (por defecto `w-56`): para que quepa en pantallas angostas. */
  menuWidth?: number
}) {
  // Selección al pulsar (antes de que el navegador seleccione la palabra bajo el cursor, macOS).
  const selectionAtPress = useRef<boolean | null>(null)
  return (
    <ContextMenuPrimitive.Trigger
      data-slot="context-menu-trigger"
      onPointerDownCapture={(e) => {
        onPointerDownCapture?.(e)
        if (e.button === 2 || e.ctrlKey) selectionAtPress.current = hasSelectionIn(e.currentTarget)
      }}
      onPointerDown={(e) => {
        onPointerDown?.(e)
        // Pulsación larga sobre un portal hijo: no es para este menú (Radix respeta el preventDefault).
        if (!fromInside(e) || claimed.has(e.nativeEvent)) return e.preventDefault()
        claimed.add(e.nativeEvent)
        fitPoint(e, menuWidth)
        if (e.pointerType !== 'mouse') ignoreReleaseOverMenu()
      }}
      onContextMenuCapture={(e: ReactMouseEvent<HTMLSpanElement>) => {
        onContextMenuCapture?.(e)
        if (!fromInside(e)) return
        const selected = selectionAtPress.current ?? hasSelectionIn(e.currentTarget)
        selectionAtPress.current = null
        // Sin propagar, Radix no lo ve y el navegador muestra su menú (copiar la selección).
        if (selected || onEditable(e)) e.stopPropagation()
      }}
      onContextMenu={(e: ReactMouseEvent<HTMLSpanElement>) => {
        onContextMenu?.(e)
        if (!fromInside(e)) e.preventDefault()
        else fitPoint(e, menuWidth)
      }}
      onKeyDown={(e: KeyboardEvent<HTMLSpanElement>) => {
        onKeyDown?.(e)
        if (e.defaultPrevented || props.disabled || !fromInside(e) || !isMenuKey(e)) return
        e.preventDefault()
        // Junto al elemento enfocado (p. ej. el enlace del título), no en la esquina (0, 0).
        const active = document.activeElement
        const from =
          active instanceof HTMLElement && e.currentTarget.contains(active)
            ? active
            : e.currentTarget
        const r = from.getBoundingClientRect()
        from.dispatchEvent(
          new window.MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            clientX: r.left + Math.min(r.width / 2, 24),
            clientY: r.bottom,
          }),
        )
      }}
      {...props}
    />
  )
}

export function ContextMenuContent({
  className,
  style,
  onContextMenu,
  collisionPadding = 8,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.Content>) {
  return (
    <ContextMenuPrimitive.Portal>
      <ContextMenuPrimitive.Content
        data-slot="context-menu-content"
        collisionPadding={collisionPadding}
        className={cn(menuContentClasses, className)}
        // Estilos en línea: ni una clase nueva en el CSS del panel (presupuesto).
        style={{
          maxHeight: 'var(--radix-context-menu-content-available-height)',
          overflowY: 'auto',
          transformOrigin: 'var(--radix-context-menu-content-transform-origin)',
          ...style,
        }}
        // Clic derecho dentro del menú: nada (ni el menú del navegador encima del nuestro).
        onContextMenu={(e) => {
          onContextMenu?.(e)
          e.preventDefault()
        }}
        {...props}
      />
    </ContextMenuPrimitive.Portal>
  )
}

export function ContextMenuItem({
  className,
  inset,
  variant = 'default',
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.Item> & {
  inset?: boolean
  variant?: 'default' | 'destructive'
}) {
  return (
    <ContextMenuPrimitive.Item
      data-slot="context-menu-item"
      className={cn(
        menuItemClasses,
        inset && 'pl-8',
        variant === 'destructive' && menuItemDestructiveClasses,
        className,
      )}
      {...props}
    />
  )
}

export function ContextMenuCheckboxItem({
  className,
  children,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.CheckboxItem>) {
  return (
    <ContextMenuPrimitive.CheckboxItem
      className={cn(menuItemClasses, 'pl-8', className)}
      {...props}
    >
      <span className={menuIndicatorClasses}>
        <ContextMenuPrimitive.ItemIndicator>
          <Check className="size-4" />
        </ContextMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </ContextMenuPrimitive.CheckboxItem>
  )
}

export function ContextMenuRadioItem({
  className,
  children,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.RadioItem>) {
  return (
    <ContextMenuPrimitive.RadioItem className={cn(menuItemClasses, 'pl-8', className)} {...props}>
      <span className={menuIndicatorClasses}>
        <ContextMenuPrimitive.ItemIndicator>
          <span className="block size-2 rounded-full bg-primary" />
        </ContextMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </ContextMenuPrimitive.RadioItem>
  )
}

export function ContextMenuLabel({
  className,
  inset,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.Label> & { inset?: boolean }) {
  return (
    <ContextMenuPrimitive.Label
      className={cn(menuLabelClasses, inset && 'pl-8', className)}
      {...props}
    />
  )
}

export function ContextMenuSeparator({
  className,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.Separator>) {
  return (
    <ContextMenuPrimitive.Separator className={cn(menuSeparatorClasses, className)} {...props} />
  )
}

export function ContextMenuShortcut({ className, ...props }: ComponentProps<'span'>) {
  return <span className={cn(menuShortcutClasses, className)} {...props} />
}

export function ContextMenuSubTrigger({
  className,
  children,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.SubTrigger>) {
  return (
    <ContextMenuPrimitive.SubTrigger
      className={cn(menuItemClasses, 'data-[state=open]:bg-accent', className)}
      {...props}
    >
      {children}
      <ChevronRight className="ml-auto size-4" />
    </ContextMenuPrimitive.SubTrigger>
  )
}

export function ContextMenuSubContent({
  className,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.SubContent>) {
  return (
    <ContextMenuPrimitive.Portal>
      <ContextMenuPrimitive.SubContent className={cn(menuContentClasses, className)} {...props} />
    </ContextMenuPrimitive.Portal>
  )
}
