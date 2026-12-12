import { CornerDownLeft, Loader2, RotateCw, Search } from 'lucide-react'
import { Dialog as DialogPrimitive } from 'radix-ui'
import { useCallback, useId, useMemo, useRef, useState } from 'react'
import { DialogOverlay } from '@/components/ui/dialog'
import { Kbd } from '@/components/ui/kbd'
import { cn, normalizeText } from '@/lib/utils'
import { type PaletteGroup, type PaletteItem, usePaletteCommands } from './palette-commands'
import { PALETTE_MIN_QUERY } from './palette-search'
import { usePaletteData } from './use-palette-data'

/**
 * Paleta de comandos (⌘K / Ctrl+K, o la lupa de la barra en móvil): módulos, creación,
 * Configuración, acciones y búsqueda de leads, propiedades y propietarios. Todo filtrado por
 * los permisos del rol (misma matriz que el menú y la API). Se carga diferida la primera vez que
 * se abre. Patrón ARIA combobox + listbox con grupos; ↑ ↓ (circulares), ↵ y Esc.
 */
export default function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)
  const listId = useId()

  const setOpen = useCallback(
    (next: boolean) => {
      onOpenChange(next)
      if (!next) {
        setQuery('')
        setActive(0)
      }
    },
    [onOpenChange],
  )
  const close = useCallback(() => setOpen(false), [setOpen])
  const commands = usePaletteCommands(close)
  const data = usePaletteData(query, close)

  const results = useMemo<PaletteItem[]>(() => {
    const q = normalizeText(query)
    // Sin texto: módulos, creación y acciones; las secciones y los datos aparecen al buscar.
    if (!q) return commands.filter((c) => c.group !== 'Secciones')
    // Con texto, por relevancia: comandos cuyo nombre empieza (o una de sus palabras empieza)
    // por el texto → datos (leads, propiedades, propietarios) → comandos que solo coinciden por
    // palabra clave o a mitad de palabra. Así "ma" muestra a "Mauricio" antes que "Tema claro".
    const strong: PaletteItem[] = []
    const weak: PaletteItem[] = []
    for (const c of commands) {
      const label = normalizeText(c.label)
      if (label.split(/[\s›]+/).some((w) => w.startsWith(q)) || label.startsWith(q)) strong.push(c)
      else if (normalizeText(`${c.label} ${c.keywords ?? ''}`).includes(q))
        weak.push({ ...c, group: 'Más resultados' })
    }
    const retry: PaletteItem[] = data.failed.length
      ? [
          {
            id: 'retry-search',
            label: 'Reintentar la búsqueda',
            detail: `No se pudo buscar en ${data.failed.join(', ').toLowerCase()}`,
            group: 'Búsqueda',
            icon: RotateCw,
            run: data.retry,
          },
        ]
      : []
    return [...strong, ...data.items, ...weak, ...retry]
  }, [commands, query, data.items, data.failed, data.retry])

  const current = Math.min(active, Math.max(results.length - 1, 0))

  const select = (index: number) => {
    setActive(index)
    listRef.current?.querySelector(`[data-index="${index}"]`)?.scrollIntoView({ block: 'nearest' })
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    const last = results.length - 1
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      select(current >= last ? 0 : current + 1)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      select(current <= 0 ? last : current - 1)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      results[current]?.run()
    }
  }

  const groups = useMemo(() => {
    const out: { group: PaletteGroup; items: { item: PaletteItem; index: number }[] }[] = []
    results.forEach((item, index) => {
      const g = out.at(-1)
      if (g && g.group === item.group) g.items.push({ item, index })
      else out.push({ group: item.group, items: [{ item, index }] })
    })
    return out
  }, [results])

  const searching = query.trim().length >= PALETTE_MIN_QUERY && data.loading
  const placeholder = data.domains.length
    ? `Buscar ${data.domains.join(', ').toLowerCase()} o ir a…`
    : 'Buscar módulos y acciones…'
  const status = searching
    ? 'Buscando…'
    : results.length === 0
      ? 'Sin resultados'
      : `${results.length} ${results.length === 1 ? 'resultado' : 'resultados'}`

  return (
    <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
      <DialogPrimitive.Portal>
        <DialogOverlay />
        <DialogPrimitive.Content
          className="anim-dialog fixed top-3 left-1/2 z-50 w-[calc(100%-1.5rem)] max-w-xl -translate-x-1/2 overflow-hidden rounded-2xl border bg-popover text-popover-foreground shadow-xl outline-none sm:top-[12vh] sm:w-[calc(100%-2rem)]"
          onKeyDown={onKeyDown}
          aria-describedby={undefined}
        >
          <DialogPrimitive.Title className="sr-only">Búsqueda y comandos</DialogPrimitive.Title>
          <div className="flex items-center gap-3 border-b px-4">
            {searching ? (
              <Loader2
                className="size-4.5 shrink-0 animate-spin text-muted-foreground"
                aria-hidden="true"
              />
            ) : (
              <Search className="size-4.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            )}
            <input
              // biome-ignore lint/a11y/noAutofocus: la paleta se abre para escribir de inmediato
              autoFocus
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setActive(0)
              }}
              placeholder={placeholder}
              aria-label={placeholder}
              className="h-14 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded="true"
              aria-controls={listId}
              aria-activedescendant={
                results[current] ? `${listId}-${results[current].id}` : undefined
              }
              autoComplete="off"
              spellCheck={false}
              enterKeyHint="go"
            />
            <DialogPrimitive.Close className="rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30">
              <Kbd>Esc</Kbd>
              <span className="sr-only">Cerrar</span>
            </DialogPrimitive.Close>
          </div>
          <p className="sr-only" aria-live="polite" aria-atomic="true">
            {status}
          </p>
          <div
            ref={listRef}
            id={listId}
            role="listbox"
            aria-label="Resultados"
            className="max-h-[min(26rem,calc(100dvh-10rem))] overflow-y-auto overscroll-contain p-2 sm:max-h-[min(26rem,60dvh)]"
          >
            {results.length === 0 && (
              <p className="px-3 py-10 text-center text-muted-foreground text-sm">
                {searching ? 'Buscando…' : `Sin resultados para “${query.trim()}”`}
              </p>
            )}
            {groups.map(({ group, items }, gi) => (
              // biome-ignore lint/a11y/useSemanticElements: grupo de opciones de un listbox ARIA (un fieldset no es hijo válido)
              <div key={group} role="group" aria-labelledby={`${listId}-g${gi}`}>
                <div
                  id={`${listId}-g${gi}`}
                  role="presentation"
                  className="flex items-center gap-2 px-3 pt-2 pb-1 font-medium text-muted-foreground text-xs"
                >
                  {group}
                </div>
                {items.map(({ item, index }) => (
                  <PaletteOption
                    key={item.id}
                    id={`${listId}-${item.id}`}
                    item={item}
                    index={index}
                    active={index === current}
                    query={item.highlight ? query : ''}
                    onHover={() => current !== index && setActive(index)}
                  />
                ))}
              </div>
            ))}
            {searching && results.length > 0 && (
              <p className="flex items-center gap-2 px-3 py-2 text-muted-foreground text-xs">
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                Buscando en {data.domains.join(', ').toLowerCase()}…
              </p>
            )}
          </div>
          <div className="hidden items-center gap-4 border-t bg-muted/40 px-4 py-2 text-muted-foreground text-xs sm:flex">
            <span className="flex items-center gap-1">
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd> navegar
            </span>
            <span className="flex items-center gap-1">
              <Kbd>↵</Kbd> abrir
            </span>
            {data.domains.length > 0 && query.trim().length < PALETTE_MIN_QUERY && (
              <span className="ml-auto">
                Escribe {PALETTE_MIN_QUERY} letras o más para buscar datos
              </span>
            )}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

function PaletteOption({
  id,
  item,
  index,
  active,
  query,
  onHover,
}: {
  id: string
  item: PaletteItem
  index: number
  active: boolean
  query: string
  onHover: () => void
}) {
  const Icon = item.icon
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: el teclado se gestiona en el contenedor (↑ ↓ ↵)
    <div
      id={id}
      role="option"
      tabIndex={-1}
      aria-selected={active}
      data-index={index}
      onMouseMove={onHover}
      onClick={() => item.run()}
      className={cn(
        'flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors duration-100',
        active ? 'bg-accent text-accent-foreground' : 'text-foreground',
      )}
    >
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="grid min-w-0 flex-1">
        <span className="truncate">
          <Highlight text={item.label} query={query} />
        </span>
        {item.detail && (
          <span className="truncate text-muted-foreground text-xs">{item.detail}</span>
        )}
      </span>
      {active && (
        <CornerDownLeft className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      )}
    </div>
  )
}

/** Resalta el texto buscado (sin distinguir tildes ni mayúsculas). */
function Highlight({ text, query }: { text: string; query: string }) {
  const q = normalizeText(query)
  // Quitar tildes conserva la longitud de un texto NFC: los índices valen para el original.
  const at = q ? normalizeText(text.normalize('NFC')).indexOf(q) : -1
  if (at < 0 || text.normalize('NFC').length !== normalizeText(text).length) return text
  const nfc = text.normalize('NFC')
  return (
    <>
      {nfc.slice(0, at)}
      <mark className="rounded-sm bg-primary/15 font-semibold text-inherit">
        {nfc.slice(at, at + q.length)}
      </mark>
      {nfc.slice(at + q.length)}
    </>
  )
}
