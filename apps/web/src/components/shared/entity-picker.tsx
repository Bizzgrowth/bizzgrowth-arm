import { Check, ChevronsUpDown, Loader2, Search, X } from 'lucide-react'
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Button } from '@/components/ui/button'
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer'
import { useFieldControlProps } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import { useIsMobile } from './responsive-dialog'

export interface PickerOption {
  value: string
  label: string
  description?: ReactNode
  leading?: ReactNode
  disabled?: boolean
}

export interface EntityPickerProps {
  value: string | null
  onChange: (value: string | null, option: PickerOption | null) => void
  options: PickerOption[]
  /** Texto del seleccionado si no está en `options` (p. ej. al editar). */
  selectedLabel?: string
  search: string
  onSearchChange: (search: string) => void
  loading?: boolean
  placeholder?: string
  searchPlaceholder?: string
  emptyText?: string
  /** Título del drawer en móvil. */
  title: string
  clearable?: boolean
  disabled?: boolean
  id?: string
  className?: string
  'aria-invalid'?: boolean
  'aria-describedby'?: string
  /** Nombre accesible si no hay `<label>` asociado por `id` (un combobox no lo toma del texto). */
  'aria-label'?: string
}

/**
 * Selector con búsqueda (propietario, lead, propiedad…). Popover en escritorio y Drawer en
 * móvil (bug A-2 de v1: el popover con teclado virtual desplazaba la pantalla). Navegable con
 * flechas, Enter y Escape; la lista es un `listbox` con `aria-activedescendant`.
 */
export function EntityPicker({
  value,
  onChange,
  options,
  selectedLabel,
  search,
  onSearchChange,
  loading = false,
  placeholder = 'Seleccionar…',
  searchPlaceholder = 'Buscar…',
  emptyText = 'Sin resultados',
  title,
  clearable = false,
  disabled = false,
  id,
  className,
  ...aria
}: EntityPickerProps) {
  const mobile = useIsMobile()
  // Dentro de un FormField toma su id/aria aunque haya un Controller en medio.
  const link = useFieldControlProps({ id, ...aria })
  const [open, setOpen] = useState(false)
  const selected = options.find((o) => o.value === value)
  const label = selected?.label ?? (value ? selectedLabel : undefined)

  const trigger = (
    <Button
      type="button"
      variant="outline"
      role="combobox"
      aria-expanded={open}
      aria-haspopup="listbox"
      disabled={disabled}
      onClick={mobile ? () => setOpen(true) : undefined}
      className={cn(
        'h-10 w-full justify-between px-3 font-normal hover:translate-y-0 active:scale-100',
        !label && 'text-muted-foreground',
        className,
      )}
      {...aria}
      {...link}
    >
      <span className="flex min-w-0 items-center gap-2 truncate">
        {selected?.leading}
        <span className="truncate">{label ?? placeholder}</span>
      </span>
      <span className="flex items-center gap-1">
        {clearable && value && (
          // biome-ignore lint/a11y/useSemanticElements: no se puede anidar un <button> en el trigger
          <span
            role="button"
            tabIndex={0}
            aria-label="Quitar selección"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              onChange(null, null)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                e.stopPropagation()
                onChange(null, null)
              }
            }}
            className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X className="size-3.5" />
          </span>
        )}
        <ChevronsUpDown className="size-4 opacity-50" aria-hidden="true" />
      </span>
    </Button>
  )

  const list = (
    <PickerList
      options={options}
      value={value}
      search={search}
      onSearchChange={onSearchChange}
      loading={loading}
      searchPlaceholder={searchPlaceholder}
      emptyText={emptyText}
      onSelect={(o) => {
        onChange(o.value, o)
        setOpen(false)
      }}
      onEscape={() => setOpen(false)}
      tall={mobile}
    />
  )

  if (mobile) {
    return (
      <>
        {trigger}
        <Drawer open={open} onOpenChange={setOpen} repositionInputs={false}>
          <DrawerContent className="h-[80dvh]">
            <DrawerHeader className="pb-2">
              <DrawerTitle>{title}</DrawerTitle>
              <DrawerDescription className="sr-only">{searchPlaceholder}</DrawerDescription>
            </DrawerHeader>
            <div className="min-h-0 flex-1 px-4 pb-4">{list}</div>
          </DrawerContent>
        </Drawer>
      </>
    )
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-(--radix-popover-trigger-width) min-w-72 p-2"
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          ;(e.currentTarget as HTMLElement).querySelector('input')?.focus()
        }}
      >
        {list}
      </PopoverContent>
    </Popover>
  )
}

function PickerList({
  options,
  value,
  search,
  onSearchChange,
  loading,
  searchPlaceholder,
  emptyText,
  onSelect,
  onEscape,
  tall,
}: {
  options: PickerOption[]
  value: string | null
  search: string
  onSearchChange: (s: string) => void
  loading: boolean
  searchPlaceholder: string
  emptyText: string
  onSelect: (o: PickerOption) => void
  onEscape: () => void
  tall: boolean
}) {
  const listId = useId()
  const enabled = useMemo(() => options.filter((o) => !o.disabled), [options])
  const [active, setActive] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)

  // biome-ignore lint/correctness/useExhaustiveDependencies: reinicia al cambiar resultados
  useEffect(() => setActive(0), [options])

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)
    el?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((a) => Math.min(a + 1, enabled.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => Math.max(a - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const o = enabled[active]
      if (o) onSelect(o)
    } else if (e.key === 'Escape') {
      onEscape()
    }
  }

  const activeOption = enabled[active]

  return (
    <div className="flex h-full flex-col gap-2">
      <Input
        value={search}
        onChange={(e) => onSearchChange(e.target.value)}
        onKeyDown={onKey}
        placeholder={searchPlaceholder}
        aria-label={searchPlaceholder}
        aria-controls={listId}
        aria-activedescendant={activeOption ? `${listId}-${activeOption.value}` : undefined}
        role="combobox"
        aria-expanded="true"
        aria-autocomplete="list"
        leading={<Search />}
        trailing={
          loading ? (
            <Loader2 className="mr-2 size-4 animate-spin text-muted-foreground" />
          ) : undefined
        }
      />
      <div
        ref={listRef}
        id={listId}
        role="listbox"
        aria-label={searchPlaceholder}
        className={cn('overflow-y-auto overscroll-contain', tall ? 'min-h-0 flex-1' : 'max-h-64')}
      >
        {options.length === 0 && !loading && (
          <p className="px-2 py-6 text-center text-muted-foreground text-sm">{emptyText}</p>
        )}
        {options.map((o) => {
          const index = enabled.indexOf(o)
          const isActive = index === active
          const isSelected = o.value === value
          return (
            <div
              key={o.value}
              id={`${listId}-${o.value}`}
              role="option"
              tabIndex={-1}
              aria-selected={isSelected}
              aria-disabled={o.disabled || undefined}
              data-index={index}
              onMouseMove={() => index >= 0 && setActive(index)}
              onClick={() => !o.disabled && onSelect(o)}
              onKeyDown={() => {}}
              className={cn(
                'flex cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 text-sm transition-colors',
                isActive && 'bg-accent text-accent-foreground',
                o.disabled && 'cursor-not-allowed opacity-50',
              )}
            >
              {o.leading}
              <span className="grid min-w-0 flex-1">
                <span className="truncate font-medium">{o.label}</span>
                {o.description && (
                  <span className="truncate text-muted-foreground text-xs">{o.description}</span>
                )}
              </span>
              {isSelected && <Check className="size-4 shrink-0 text-primary" aria-hidden="true" />}
            </div>
          )
        })}
      </div>
    </div>
  )
}
