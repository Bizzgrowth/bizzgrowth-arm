import type { ComponentType, ReactElement, ReactNode } from 'react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from './context-menu'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './dropdown-menu'

/*
 * Menú de acciones DECLARATIVO: una lista de entradas (sin lógica de negocio) que se pinta igual
 * en el botón «⋯» (`ActionDropdownMenu`) y en el clic derecho (`ActionContextMenu`). Cada módulo
 * arma su lista UNA vez (p. ej. `usePropertyActions`) y la pasa a los dos: nunca muestran
 * opciones distintas. Guía: `docs/arquitectura/FRONTEND.md` › «Menús de acciones».
 */

export type ActionMenuRadioOption = {
  value: string
  label: ReactNode
  disabled?: boolean
  /** Texto corto a la derecha (p. ej. por qué está deshabilitada). */
  hint?: ReactNode
}

export type ActionMenuEntry =
  | {
      type: 'item'
      id: string
      label: ReactNode
      icon?: ReactNode
      onSelect?: () => void
      /** Ítem que es un enlace: recibe el contenido y devuelve `<Link>`/`<a>` con él dentro. */
      render?: (content: ReactNode) => ReactElement
      disabled?: boolean
      destructive?: boolean
    }
  | { type: 'separator'; id: string }
  | { type: 'label'; id: string; label: ReactNode }
  | {
      type: 'radio'
      id: string
      value: string
      onValueChange: (value: string) => void
      options: ActionMenuRadioOption[]
    }

/**
 * Quita separadores sobrantes (al principio, al final o seguidos) y etiquetas sin nada debajo:
 * así cada módulo arma la lista con condiciones por permiso sin cuidar los bordes.
 */
export function tidyEntries(entries: readonly (ActionMenuEntry | false | null | undefined)[]) {
  const out: ActionMenuEntry[] = []
  for (const e of entries) {
    if (!e) continue
    if (e.type === 'separator') {
      while (out.at(-1)?.type === 'label') out.pop()
      const last = out.at(-1)
      if (!last || last.type === 'separator') continue
    }
    out.push(e)
  }
  while (out.length && ['separator', 'label'].includes(out.at(-1)?.type ?? '')) out.pop()
  return out
}

type Parts = {
  Item: ComponentType<{
    children?: ReactNode
    onSelect?: (event: Event) => void
    disabled?: boolean
    asChild?: boolean
    variant?: 'default' | 'destructive'
  }>
  Separator: ComponentType<object>
  Label: ComponentType<{ children?: ReactNode }>
  RadioGroup: ComponentType<{
    value?: string
    onValueChange?: (value: string) => void
    children?: ReactNode
  }>
  RadioItem: ComponentType<{ value: string; disabled?: boolean; children?: ReactNode }>
}

const DROPDOWN: Parts = {
  Item: DropdownMenuItem,
  Separator: DropdownMenuSeparator,
  Label: DropdownMenuLabel,
  RadioGroup: DropdownMenuRadioGroup,
  RadioItem: DropdownMenuRadioItem,
}

const CONTEXT: Parts = {
  Item: ContextMenuItem,
  Separator: ContextMenuSeparator,
  Label: ContextMenuLabel,
  RadioGroup: ContextMenuRadioGroup,
  RadioItem: ContextMenuRadioItem,
}

/** Pinta las entradas con las piezas del menú indicado (desplegable o contextual). */
export function ActionMenuEntries({
  entries,
  kind,
}: {
  entries: readonly ActionMenuEntry[]
  kind: 'dropdown' | 'context'
}) {
  const P = kind === 'dropdown' ? DROPDOWN : CONTEXT
  return entries.map((e) => {
    if (e.type === 'separator') return <P.Separator key={e.id} />
    if (e.type === 'label') return <P.Label key={e.id}>{e.label}</P.Label>
    if (e.type === 'radio') {
      return (
        <P.RadioGroup
          key={e.id}
          value={e.value}
          onValueChange={(v) => {
            if (v !== e.value) e.onValueChange(v)
          }}
        >
          {e.options.map((o) => (
            <P.RadioItem key={o.value} value={o.value} disabled={o.disabled}>
              {o.label}
              {o.hint && <span className="ml-auto text-muted-foreground text-xs">{o.hint}</span>}
            </P.RadioItem>
          ))}
        </P.RadioGroup>
      )
    }
    const content = (
      <>
        {e.icon}
        {e.label}
      </>
    )
    return (
      <P.Item
        key={e.id}
        disabled={e.disabled}
        variant={e.destructive ? 'destructive' : 'default'}
        onSelect={e.onSelect}
        asChild={!!e.render}
      >
        {e.render ? e.render(content) : content}
      </P.Item>
    )
  })
}

/**
 * Botón «⋯» (o el disparador que se pase) con las entradas. `trigger` debe aceptar ref y
 * props (un `<Button>` o `<button>`). Sin entradas no pinta nada.
 */
export function ActionDropdownMenu({
  entries,
  trigger,
  align = 'end',
  contentClassName = 'w-56',
}: {
  entries: readonly ActionMenuEntry[]
  trigger: ReactElement
  align?: 'start' | 'center' | 'end'
  contentClassName?: string
}) {
  if (entries.length === 0) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent
        align={align}
        className={contentClassName}
        // Dentro del menú, el clic derecho no hace nada (ni abre el contextual del contenedor).
        onContextMenu={(e) => e.preventDefault()}
      >
        <ActionMenuEntries entries={entries} kind="dropdown" />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * Clic derecho (y pulsación larga, tecla de menú o Mayús+F10) sobre `children` con las mismas
 * entradas. `children` es UN elemento que acepta ref y props (se usa `asChild`). Sin entradas,
 * el clic derecho del navegador sigue normal.
 */
export function ActionContextMenu({
  entries,
  children,
  contentClassName = 'w-56',
  menuWidth = 224,
}: {
  entries: readonly ActionMenuEntry[]
  children: ReactElement
  /** Si cambia el ancho (`w-…`), pasar también `menuWidth` en px (encaje en móvil). */
  contentClassName?: string
  menuWidth?: number
}) {
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild disabled={entries.length === 0} menuWidth={menuWidth}>
        {children}
      </ContextMenuTrigger>
      {entries.length > 0 && (
        <ContextMenuContent className={contentClassName}>
          <ActionMenuEntries entries={entries} kind="context" />
        </ContextMenuContent>
      )}
    </ContextMenu>
  )
}
