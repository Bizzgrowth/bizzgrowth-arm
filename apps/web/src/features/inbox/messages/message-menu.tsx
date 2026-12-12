import type { Message } from '@inmobiliaria/contracts'
import { ChevronDown } from 'lucide-react'
import {
  type ComponentType,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import { useThreadActions } from './context'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from './context-menu'
import {
  type Gate,
  type MenuEntry,
  QUICK_REACTIONS,
  useMenuEntries,
  useMessageGates,
} from './menu-model'
import { useMessageActions } from './use-message-actions'

/*
 * Menú de un mensaje como WhatsApp, con DOS puertas al mismo contenido
 * (`useMenuEntries`, sin duplicar opciones):
 *  - el chevrón de la burbuja (clic, Enter/Espacio) y el TECLADO: tecla de menú o Mayús+F10 con
 *    el foco en el mensaje abren este mismo menú con el foco en la primera opción;
 *  - el clic derecho (escritorio): menú contextual propio en el punto del puntero, no el del
 *    navegador. Si había texto seleccionado dentro de la burbuja, ofrece «Copiar selección» (la
 *    selección con el mouse sigue funcionando igual);
 *  - la pulsación larga (táctil, 500 ms sin moverse): el mismo menú, anclado a la burbuja para
 *    que nunca se salga de la pantalla del celular.
 */

type ItemProps = {
  disabled?: boolean
  onSelect?: (e: Event) => void
  variant?: 'default' | 'destructive'
  className?: string
  title?: string
  children?: ReactNode
}
interface Prims {
  Item: ComponentType<ItemProps>
  Separator: ComponentType<{ className?: string }>
}

function Reasons({ gate }: { gate: Gate }) {
  if (gate.ok || !gate.reason) return null
  return (
    <span className="max-w-56 text-[0.6875rem] text-muted-foreground leading-snug">
      {gate.reason}
    </span>
  )
}

function ReactionBar({ msg }: { msg: Message }) {
  const ctx = useThreadActions()
  const actions = useMessageActions(msg.conversationId)
  const gates = useMessageGates(msg)
  const mine = msg.reactions?.find((r) => r.by === 'team' && r.userId === ctx?.userId)?.emoji
  return (
    <>
      <fieldset className="flex items-center justify-between gap-1 border-0 px-1 py-1">
        <legend className="sr-only">Reaccionar</legend>
        {QUICK_REACTIONS.map((e) => (
          <button
            key={e}
            type="button"
            disabled={!gates.react.ok || actions.react.isPending}
            title={gates.react.reason ?? `Reaccionar ${e}`}
            aria-label={`Reaccionar ${e}`}
            aria-pressed={mine === e}
            onClick={() => actions.react.mutate({ id: msg.id, emoji: mine === e ? null : e })}
            className={cn(
              'grid size-8 place-items-center rounded-full text-lg transition hover:scale-110 hover:bg-accent disabled:opacity-40 disabled:hover:scale-100',
              mine === e && 'bg-primary/15',
            )}
          >
            {e}
          </button>
        ))}
      </fieldset>
      {!gates.react.ok && gates.react.reason && (
        <p className="px-2 pb-1 text-[0.6875rem] text-muted-foreground">{gates.react.reason}</p>
      )}
    </>
  )
}

function MenuBody({ msg, entries, p }: { msg: Message; entries: MenuEntry[]; p: Prims }) {
  return (
    <>
      <ReactionBar msg={msg} />
      <p.Separator />
      {entries.map((e) => (
        <MenuRow key={e.key} entry={e} p={p} />
      ))}
    </>
  )
}

function MenuRow({ entry: e, p }: { entry: MenuEntry; p: Prims }) {
  return (
    <>
      {e.divider && <p.Separator />}
      <p.Item
        disabled={!e.gate.ok}
        onSelect={e.onSelect}
        variant={e.destructive ? 'destructive' : 'default'}
        className="items-start"
        title={e.gate.reason}
      >
        <span className="mt-0.5">{e.icon}</span>
        <span className="grid">
          <span>{e.label}</span>
          <Reasons gate={e.gate} />
        </span>
      </p.Item>
    </>
  )
}

const DROPDOWN: Prims = { Item: DropdownMenuItem, Separator: DropdownMenuSeparator }
const CONTEXT: Prims = { Item: ContextMenuItem, Separator: ContextMenuSeparator }

/** Texto seleccionado DENTRO de este elemento (para «Copiar selección»). */
function selectionInside(el: Element | null): string {
  const sel = typeof window === 'undefined' ? null : window.getSelection()
  if (!el || !sel || sel.isCollapsed || !sel.anchorNode) return ''
  return el.contains(sel.anchorNode) ? sel.toString().trim() : ''
}

const isMenuKey = (e: KeyboardEvent) => e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')

/**
 * Envuelve la burbuja: clic derecho / pulsación larga → menú contextual; tecla de menú o
 * Mayús+F10 → el menú del chevrón. `chevron` es el disparador visible dentro de la burbuja.
 */
export function MessageActions({
  msg,
  mine,
  children,
}: {
  msg: Message
  mine: boolean
  /** Devuelve la burbuja (UN elemento que acepta ref y eventos); recibe el chevrón a ubicar. */
  children: (chevron: ReactNode) => ReactElement
}) {
  const ctx = useThreadActions()
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState('')
  const fromKeyboard = useRef(0)
  const press = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null)
  const area = useRef<HTMLSpanElement>(null)
  const entries = useMenuEntries(msg, selected)
  // La pulsación larga pendiente no sobrevive a la burbuja (se desmonta al cambiar de chat).
  useEffect(
    () => () => {
      if (press.current) clearTimeout(press.current.timer)
    },
    [],
  )
  if (!ctx || msg.id.startsWith('pending-')) return children(null)

  const openFromChevron = () => {
    fromKeyboard.current = Date.now()
    setSelected('')
    setOpen(true)
  }
  const cancelPress = () => {
    if (press.current) clearTimeout(press.current.timer)
    press.current = null
  }
  // Táctil: pulsación larga (500 ms, sin moverse) → el menú anclado a la burbuja, que se
  // reacomoda dentro de la pantalla (el del punto del dedo se saldría por el borde en un celular).
  const onPointerDown = (e: PointerEvent<HTMLSpanElement>) => {
    if (e.pointerType === 'mouse') return
    e.preventDefault() // Radix no abre su menú en el punto: abrimos el anclado.
    cancelPress()
    press.current = {
      x: e.clientX,
      y: e.clientY,
      timer: setTimeout(() => {
        press.current = null
        navigator.vibrate?.(12)
        openFromChevron()
      }, 500),
    }
  }
  const onPointerMove = (e: PointerEvent<HTMLSpanElement>) => {
    const p = press.current
    if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) cancelPress()
  }

  const onKeyDown = (e: KeyboardEvent<HTMLSpanElement>) => {
    if (!isMenuKey(e)) return
    e.preventDefault()
    openFromChevron()
  }
  const onContextMenu = (e: MouseEvent<HTMLSpanElement>) => {
    // La tecla de menú (y la pulsación larga en Android) también disparan `contextmenu`: ya se
    // abrió el del chevrón.
    if (Date.now() - fromKeyboard.current < 1500 || press.current) {
      cancelPress()
      e.preventDefault()
      return
    }
    setSelected(selectionInside(area.current))
  }
  const chevron = (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger
        aria-label="Acciones del mensaje (tecla de menú o Mayús+F10)"
        className={cn(
          'grid size-6 place-items-center rounded-full opacity-70 outline-none transition sm:opacity-0 sm:group-hover/bubble:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100',
          mine ? 'hover:bg-primary-foreground/20' : 'hover:bg-accent',
        )}
      >
        <ChevronDown className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align={mine ? 'end' : 'start'} className="w-64">
        <MenuBody msg={msg} entries={entries} p={DROPDOWN} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
  return (
    <ContextMenu onOpenChange={(o) => !o && setSelected('')}>
      {/* La burbuja misma es el disparador (sin envoltorio: no cambia su ancho máximo). */}
      <ContextMenuTrigger
        asChild
        ref={area}
        className="msg-press"
        onKeyDown={onKeyDown}
        onContextMenu={onContextMenu}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={cancelPress}
        onPointerCancel={cancelPress}
      >
        {children(chevron)}
      </ContextMenuTrigger>
      <ContextMenuContent className="w-64">
        <MenuBody msg={msg} entries={entries} p={CONTEXT} />
      </ContextMenuContent>
    </ContextMenu>
  )
}
