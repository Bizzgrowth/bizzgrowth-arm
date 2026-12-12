import { Search } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { cn } from '@/lib/utils'

/**
 * Búsqueda libre dentro de la barra fija del listado: en el celular es lo primero de la
 * barra; en escritorio queda a la izquierda. Se aplica al enviar (Enter) o al salir del campo,
 * no con cada letra (cada cambio es una consulta y una URL nueva).
 */
export function ResultsSearchField({
  value,
  onCommit,
  className,
}: {
  value: string | undefined
  onCommit: (q: string | undefined) => void
  className?: string
}) {
  const id = useId()
  const [draft, setDraft] = useState(value ?? '')
  useEffect(() => setDraft(value ?? ''), [value])
  const commit = () => {
    const next = draft.trim() || undefined
    if (next !== value) onCommit(next)
  }
  return (
    <search aria-label="Buscar en los resultados" className={cn('flex min-w-0', className)}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          commit()
        }}
        className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-lg border border-input bg-card px-3 shadow-xs transition-[border-color,box-shadow] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/20"
      >
        <label htmlFor={id} className="sr-only">
          Buscar por barrio, ciudad o palabra clave
        </label>
        <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <input
          id={id}
          type="search"
          enterKeyHint="search"
          autoComplete="off"
          maxLength={100}
          placeholder="Buscar barrio, ciudad…"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        />
      </form>
    </search>
  )
}
