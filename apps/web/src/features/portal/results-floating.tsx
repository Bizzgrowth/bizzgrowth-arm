import { ArrowUp, List, Map as MapIcon } from 'lucide-react'
import { type RefObject, useEffect, useState } from 'react'
import { cn } from '@/lib/utils'

/**
 * ¿Se está recorriendo el listado? `inside`: la sección ocupa la pantalla; `deep`: ya se bajó más
 * de una pantalla dentro de ella (para «Volver arriba»). Un solo observador + scroll pasivo.
 */
function useListingPosition(section: RefObject<HTMLElement | null>) {
  const [state, setState] = useState({ inside: false, deep: false })
  useEffect(() => {
    const el = section.current
    if (!el) return
    const update = () => {
      const r = el.getBoundingClientRect()
      const vh = window.innerHeight
      const inside = r.top < vh * 0.6 && r.bottom > vh * 0.4
      const deep = inside && r.top < -vh
      setState((s) => (s.inside === inside && s.deep === deep ? s : { inside, deep }))
    }
    update()
    window.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update, { passive: true })
    return () => {
      window.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [section])
  return state
}

const FLOAT =
  'fixed z-30 inline-flex h-12 items-center justify-center gap-2 rounded-full bg-foreground font-medium text-background text-sm shadow-lg outline-none transition-[opacity,translate] duration-300 ease-(--ease-out-expo) focus-visible:ring-[3px] focus-visible:ring-ring/50 motion-reduce:transition-none'

/**
 * Botones flotantes del listado, solo mientras se recorre: «Mapa / Lista» en el celular
 * (en escritorio la vista se elige en la barra) y «Volver arriba» (lleva al inicio del listado,
 * no al de la página: ahí están la barra y el conteo).
 */
export function ResultsFloating({
  section,
  map,
  onToggleMap,
  onTop,
}: {
  section: RefObject<HTMLElement | null>
  map: boolean
  onToggleMap: () => void
  onTop: () => void
}) {
  const { inside, deep } = useListingPosition(section)
  const hidden = 'pointer-events-none translate-y-4 opacity-0'
  return (
    <>
      <button
        type="button"
        onClick={onToggleMap}
        aria-hidden={!inside}
        tabIndex={inside ? undefined : -1}
        className={cn(
          FLOAT,
          'bottom-[max(1.25rem,env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 px-5 lg:hidden',
          !inside && hidden,
        )}
      >
        {map ? (
          <List className="size-4" aria-hidden="true" />
        ) : (
          <MapIcon className="size-4" aria-hidden="true" />
        )}
        {map ? 'Lista' : 'Mapa'}
      </button>
      <button
        type="button"
        onClick={onTop}
        aria-label="Volver arriba"
        aria-hidden={!deep}
        tabIndex={deep ? undefined : -1}
        className={cn(
          FLOAT,
          'right-4 bottom-[max(1.25rem,env(safe-area-inset-bottom))] w-12 sm:right-6 lg:bottom-8',
          !deep && hidden,
        )}
      >
        <ArrowUp className="size-5" aria-hidden="true" />
      </button>
    </>
  )
}
