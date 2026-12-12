import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Fragment, type MouseEvent, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

/**
 * Páginas a mostrar: siempre la primera y la última, la actual con `siblings` a cada lado y
 * `'gap'` donde se saltan páginas ("1 … 4 5 6 … 12"). Un hueco de una sola página se muestra
 * como su número (no tiene sentido "1 … 3").
 */
export function pageItems(current: number, total: number, siblings = 1): (number | 'gap')[] {
  if (total <= 1) return total === 1 ? [1] : []
  const from = Math.max(2, current - siblings)
  const to = Math.min(total - 1, current + siblings)
  const items: (number | 'gap')[] = [1]
  if (from === 3) items.push(2)
  else if (from > 3) items.push('gap')
  for (let p = from; p <= to; p++) items.push(p)
  if (to === total - 2) items.push(total - 1)
  else if (to < total - 2) items.push('gap')
  items.push(total)
  return items
}

const ITEM =
  'inline-flex h-10 min-w-10 items-center justify-center gap-1 rounded-lg px-3 font-medium text-sm tabular-nums outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/30'

function PageLink({
  page,
  href,
  onPage,
  current,
  label,
  className,
  children,
}: {
  page: number
  href: (page: number) => string
  onPage: (page: number) => void
  current?: boolean
  label?: string
  className?: string
  children: ReactNode
}) {
  const go = (e: MouseEvent<HTMLAnchorElement>) => {
    // Con modificadores (nueva pestaña) se deja al navegador.
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
    e.preventDefault()
    if (!current) onPage(page)
  }
  return (
    <a
      href={href(page)}
      onClick={go}
      aria-current={current ? 'page' : undefined}
      aria-label={label}
      className={cn(
        ITEM,
        current ? 'bg-foreground text-background' : 'hover:bg-accent hover:text-foreground',
        className,
      )}
    >
      {children}
    </a>
  )
}

/**
 * Paginación numerada del listado: enlaces reales `?page=N` (se pueden abrir en otra
 * pestaña, compartir y rastrear) que, con JS, cambian la página sin recargar. En el celular solo
 * la actual y sus vecinas; debajo, "Página 2 de 5".
 */
export function PortalPagination({
  page,
  totalPages,
  href,
  onPage,
}: {
  page: number
  totalPages: number
  href: (page: number) => string
  onPage: (page: number) => void
}) {
  if (totalPages <= 1) return null
  const numbers = (list: (number | 'gap')[]) => list.filter((i): i is number => i !== 'gap')
  const wide = numbers(pageItems(page, totalPages, 2))
  const narrow = numbers(pageItems(page, totalPages, 1))
  // Escritorio: actual ± 2; celular: actual ± 1. Cada "…" se ve solo donde hay un salto.
  const jumpAfter = (list: number[], n: number) => {
    const i = list.indexOf(n)
    return i >= 0 && i < list.length - 1 && (list[i + 1] ?? n) > n + 1
  }
  return (
    <nav aria-label="Páginas de resultados" className="grid justify-items-center gap-3 pt-8">
      <ul className="flex flex-wrap items-center justify-center gap-1">
        <li>
          {page > 1 ? (
            <PageLink page={page - 1} href={href} onPage={onPage} label="Página anterior">
              <ChevronLeft className="size-4" aria-hidden="true" />
              <span className="max-sm:hidden">Anterior</span>
            </PageLink>
          ) : (
            <span
              className={cn(ITEM, 'pointer-events-none text-muted-foreground/50')}
              aria-hidden="true"
            >
              <ChevronLeft className="size-4" />
              <span className="max-sm:hidden">Anterior</span>
            </span>
          )}
        </li>
        {wide.map((item) => {
          const gapWide = jumpAfter(wide, item)
          const gapNarrow = jumpAfter(narrow, item)
          return (
            <Fragment key={item}>
              <li className={cn(!narrow.includes(item) && 'max-sm:hidden')}>
                <PageLink
                  page={item}
                  href={href}
                  onPage={onPage}
                  current={item === page}
                  label={`Página ${item}`}
                >
                  {item}
                </PageLink>
              </li>
              {(gapWide || gapNarrow) && (
                <li
                  aria-hidden="true"
                  className={cn(
                    'px-1 text-muted-foreground',
                    !gapNarrow && 'max-sm:hidden',
                    !gapWide && 'sm:hidden',
                  )}
                >
                  …
                </li>
              )}
            </Fragment>
          )
        })}
        <li>
          {page < totalPages ? (
            <PageLink page={page + 1} href={href} onPage={onPage} label="Página siguiente">
              <span className="max-sm:hidden">Siguiente</span>
              <ChevronRight className="size-4" aria-hidden="true" />
            </PageLink>
          ) : (
            <span
              className={cn(ITEM, 'pointer-events-none text-muted-foreground/50')}
              aria-hidden="true"
            >
              <span className="max-sm:hidden">Siguiente</span>
              <ChevronRight className="size-4" />
            </span>
          )}
        </li>
      </ul>
      <p className="text-muted-foreground text-sm">
        Página {page} de {totalPages}
      </p>
    </nav>
  )
}
