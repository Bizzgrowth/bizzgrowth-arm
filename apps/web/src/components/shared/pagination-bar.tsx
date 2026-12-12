import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** Páginas visibles: 1 … 4 5 [6] 7 8 … 20 */
export function pageWindow(page: number, totalPages: number): (number | 'gap')[] {
  if (totalPages <= 7) return Array.from({ length: totalPages }, (_, i) => i + 1)
  const pages = new Set([1, totalPages, page - 1, page, page + 1])
  const sorted = [...pages].filter((p) => p >= 1 && p <= totalPages).sort((a, b) => a - b)
  const out: (number | 'gap')[] = []
  for (const [i, p] of sorted.entries()) {
    const prev = sorted[i - 1]
    if (prev !== undefined && p - prev > 1) out.push('gap')
    out.push(p)
  }
  return out
}

/** Paginación de servidor accesible ("Mostrando 21–40 de 135"). */
export function PaginationBar({
  page,
  pageSize,
  total,
  totalPages,
  onPageChange,
  className,
  noun = 'resultados',
}: {
  page: number
  pageSize: number
  total: number
  totalPages: number
  onPageChange: (page: number) => void
  className?: string
  noun?: string
}) {
  if (total === 0) return null
  const from = (page - 1) * pageSize + 1
  const to = Math.min(page * pageSize, total)
  return (
    <nav
      aria-label="Paginación"
      className={cn(
        'flex flex-col items-center justify-between gap-3 text-sm sm:flex-row',
        className,
      )}
    >
      <p className="text-muted-foreground tabular-nums" aria-live="polite">
        Mostrando {from}–{to} de {total} {noun}
      </p>
      {totalPages > 1 && (
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
            aria-label="Página anterior"
          >
            <ChevronLeft />
          </Button>
          {pageWindow(page, totalPages).map((p, i) =>
            p === 'gap' ? (
              <span
                // biome-ignore lint/suspicious/noArrayIndexKey: separadores sin identidad
                key={`gap-${i}`}
                className="px-1 text-muted-foreground"
                aria-hidden="true"
              >
                …
              </span>
            ) : (
              <Button
                key={p}
                variant={p === page ? 'default' : 'ghost'}
                size="icon-sm"
                aria-current={p === page ? 'page' : undefined}
                aria-label={`Página ${p}`}
                onClick={() => onPageChange(p)}
                className="tabular-nums"
              >
                {p}
              </Button>
            ),
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={page >= totalPages}
            onClick={() => onPageChange(page + 1)}
            aria-label="Página siguiente"
          >
            <ChevronRight />
          </Button>
        </div>
      )}
    </nav>
  )
}
