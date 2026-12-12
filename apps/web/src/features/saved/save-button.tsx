import { Heart } from 'lucide-react'
import { type MouseEvent, useRef } from 'react'
import { cn } from '@/lib/utils'
import { publicToast } from './public-toast'
import {
  getSaved,
  restoreSaved,
  SAVED_LIMIT,
  type SavedInput,
  toggleSaved,
  useIsSaved,
} from './saved-store'

/*
 * Corazón "Guardar". Dos formas:
 *  - `overlay`: sobre la foto de la tarjeta del portal. La tarjeta entera es un enlace (su
 *    `::after` la cubre con z-1): el botón NO va dentro del enlace (sería contenido interactivo
 *    anidado), va al lado con z-2, como el botón de WhatsApp de la vista Lista.
 *  - `pill`: botón con texto en la ficha ("Guardar" / "Guardado").
 * Microanimación con Web Animations (sin motion: las islas de destacados y recientes no lo cargan)
 * y nada si la persona pidió movimiento reducido.
 */

const RED = 'fill-[#e5484d] stroke-[#e5484d]'

function pop(el: Element | null) {
  if (!el || typeof el.animate !== 'function') return
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
  el.animate(
    [
      { transform: 'scale(1)' },
      { transform: 'scale(1.28)', offset: 0.35 },
      { transform: 'scale(0.94)', offset: 0.7 },
      { transform: 'scale(1)' },
    ],
    { duration: 420, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
  )
}

/** Guarda o quita con su aviso (y "Deshacer" al quitar). Devuelve si quedó guardado. */
export function toggleWithToast(input: SavedInput): boolean {
  const before = getSaved().find((e) => e.id === input.id.toLowerCase())
  const result = toggleSaved(input)
  if (result === 'full') {
    publicToast(`Ya tienes ${SAVED_LIMIT} guardados: quita alguno para guardar más.`)
  } else if (result === 'saved') {
    publicToast('Guardado. Lo encuentras en Guardados.')
  } else {
    publicToast(
      'Quitado de guardados',
      before ? { label: 'Deshacer', onClick: () => restoreSaved(before) } : undefined,
    )
  }
  return result === 'saved'
}

export function SaveButton({
  id,
  title,
  input,
  variant = 'overlay',
  className,
}: {
  id: string
  /** Para el nombre accesible del corazón de la tarjeta ("Guardar: <título>"). */
  title: string
  /** Se arma al pulsar (la tarjeta no calcula la instantánea en cada render). */
  input: () => SavedInput
  variant?: 'overlay' | 'pill'
  className?: string
}) {
  const icon = useRef<SVGSVGElement>(null)
  const saved = useIsSaved(id)
  const onClick = (e: MouseEvent<HTMLButtonElement>) => {
    // Por si algún contenedor escucha el clic (la tarjeta es un enlace por debajo).
    e.preventDefault()
    e.stopPropagation()
    if (toggleWithToast(input())) pop(icon.current)
  }
  const label = saved ? 'Quitar de guardados' : 'Guardar'

  if (variant === 'pill') {
    return (
      <button
        type="button"
        aria-pressed={saved}
        aria-label={label}
        onClick={onClick}
        className={cn(
          'inline-flex h-10 select-none items-center gap-2 rounded-lg px-3 font-medium text-sm outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/45',
          className,
        )}
      >
        <Heart
          ref={icon}
          aria-hidden="true"
          className={cn('size-[1.125rem] transition-colors', saved && RED)}
        />
        <span className="max-sm:hidden">{saved ? 'Guardado' : 'Guardar'}</span>
      </button>
    )
  }

  return (
    <button
      type="button"
      aria-pressed={saved}
      onClick={onClick}
      className={cn(
        'group/save absolute top-1.5 right-1.5 z-[2] grid size-10 place-items-center rounded-full outline-none focus-visible:ring-[3px] focus-visible:ring-white/90',
        className,
      )}
    >
      <Heart
        ref={icon}
        aria-hidden="true"
        className={cn(
          'size-6 stroke-[1.75] drop-shadow-[0_1px_2px_rgb(0_0_0/0.45)] transition-[fill,stroke,scale] duration-200 group-hover/save:scale-110 group-active/save:scale-95 motion-reduce:transition-none',
          saved ? RED : 'fill-black/35 stroke-white',
        )}
      />
      <span className="sr-only">
        {label}: {title}
      </span>
    </button>
  )
}
