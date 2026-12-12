import { Search, X } from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import { Input } from './input'

/**
 * Barra de herramientas común de los listados. Un solo patrón para todos los módulos:
 *
 * ```
 * Escritorio (contenedor ≥ 56rem), una línea alineada:
 *   [ búsqueda (crece) ][ filtros… ][ extras ][ orden ][ vista ][ + Principal ]
 * Tablet y móvil:
 *   [ búsqueda (crece)                       ][ + Principal ]
 *   [ filtros… (se reparten el ancho)        ][ orden ][ vista ]
 * Debajo (opcional, ancho completo): chips de filtros activos (`footer`).
 * ```
 *
 * Responde al ancho del CONTENEDOR (container queries), no al de la ventana: con el menú
 * lateral abierto o cerrado se reacomoda igual. Todos los controles miden 40 px de alto.
 *
 * ```tsx
 * <DataToolbar
 *   search={q} onSearchChange={setQ}
 *   filters={<Select … />} sort={<SortSelect … />} view={<ViewToggle … />}
 *   primary={<Button>Nuevo</Button>}
 * />
 * ```
 */
export function DataToolbar({
  search = '',
  onSearchChange,
  searchPlaceholder = 'Buscar…',
  debounceMs = 250,
  filters,
  actions,
  sort,
  view,
  primary,
  footer,
  label = 'Herramientas del listado',
  className,
  disabled = false,
}: {
  search?: string
  onSearchChange?: (value: string) => void
  searchPlaceholder?: string
  debounceMs?: number
  /** Selectores y botones de filtro. En pantallas angostas se reparten el ancho disponible. */
  filters?: ReactNode
  /** Controles secundarios (Limpiar, indicador en vivo, contador…), antes del orden. */
  actions?: ReactNode
  /** Selector de orden. */
  sort?: ReactNode
  /** Conmutador de vista (tarjetas / lista / calendario…). */
  view?: ReactNode
  /** Acción principal ("Nuevo …"): siempre visible y al final de la línea. */
  primary?: ReactNode
  /** Fila bajo la barra a ancho completo (chips de filtros activos, resumen…). */
  footer?: ReactNode
  label?: string
  className?: string
  disabled?: boolean
}) {
  const [value, setValue] = useState(search)
  const onChangeRef = useRef(onSearchChange)
  onChangeRef.current = onSearchChange

  useEffect(() => setValue(search), [search])

  useEffect(() => {
    if (value === search) return
    const t = setTimeout(() => onChangeRef.current?.(value), debounceMs)
    return () => clearTimeout(t)
  }, [value, search, debounceMs])

  const hasSearch = onSearchChange !== undefined || disabled
  const hasEnd = !!(sort || view)
  // En angosto la búsqueda comparte la primera fila solo con el botón principal.
  const breakAfterSearch = hasSearch && !!(filters || actions || hasEnd)

  return (
    <div className={cn('@container', className)}>
      <div
        role="toolbar"
        aria-label={label}
        data-slot="data-toolbar"
        className="flex flex-wrap items-center gap-2"
      >
        {hasSearch && (
          <div className="order-1 min-w-0 flex-[1_1_12rem] @4xl:min-w-56">
            <Input
              type="search"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              leading={<Search />}
              disabled={disabled}
              trailing={
                value ? (
                  <button
                    type="button"
                    onClick={() => {
                      setValue('')
                      onChangeRef.current?.('')
                    }}
                    className="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                    aria-label="Limpiar búsqueda"
                  >
                    <X className="size-4" />
                  </button>
                ) : undefined
              }
              className="[&::-webkit-search-cancel-button]:hidden"
            />
          </div>
        )}
        {primary && (
          <div
            data-slot="toolbar-primary"
            className={cn(
              'flex shrink-0 items-center gap-2 @4xl:order-6 @4xl:ml-auto',
              // Sin búsqueda, el botón va al final, junto a orden/vista (o empujado a la derecha).
              hasSearch ? 'order-2' : hasEnd ? 'order-6' : 'order-6 ml-auto',
            )}
          >
            {primary}
          </div>
        )}
        {breakAfterSearch && (
          <div aria-hidden="true" className="order-3 -my-1 h-0 basis-full @4xl:hidden" />
        )}
        {filters && (
          <div
            data-slot="toolbar-filters"
            className={cn(
              'order-4 flex min-w-0 flex-wrap items-center gap-2 @4xl:order-2 @4xl:flex-none',
              // Angosto: cada filtro crece y se reparten el ancho (sin desbordes).
              'flex-[999_1_100%] *:min-w-0 *:flex-[1_1_9.5rem] @md:flex-[999_1_auto]',
              '@4xl:*:flex-none',
            )}
          >
            {filters}
          </div>
        )}
        {actions && (
          <div
            data-slot="toolbar-actions"
            className="order-5 flex shrink-0 items-center gap-2 @4xl:order-3"
          >
            {actions}
          </div>
        )}
        {hasEnd && (
          <div
            data-slot="toolbar-end"
            className={cn(
              'order-5 ml-auto flex min-w-0 items-center gap-2 @4xl:order-4',
              // Con búsqueda, ella ocupa el espacio libre; sin búsqueda, orden/vista van a la derecha.
              hasSearch && '@4xl:ml-0',
              // Móvil: orden y vista ocupan su propia fila; el selector de orden se estira.
              '@max-md:flex-1 @max-md:[&>[data-slot=select-trigger]]:flex-1',
            )}
          >
            {sort}
            {view}
          </div>
        )}
      </div>
      {footer && <div className="mt-2 empty:hidden">{footer}</div>}
    </div>
  )
}

/**
 * Texto del botón principal de la barra: en contenedores angostos queda solo el icono (el texto
 * sigue disponible para lectores de pantalla) para que el botón comparta fila con la búsqueda.
 *
 * ```tsx
 * <Button asChild><Link to="/x/new"><Plus /><ToolbarLabel>Nuevo</ToolbarLabel></Link></Button>
 * ```
 */
export function ToolbarLabel({ children }: { children: ReactNode }) {
  return <span className="@max-md:sr-only">{children}</span>
}
