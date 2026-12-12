import { Check, MessageCircle } from 'lucide-react'
import { cn } from '@/lib/utils'

/** Lo que necesita cada mosaico de la galería para la casilla «Enviar por WhatsApp». */
export interface WhatsappChoice {
  /** Posición en la selección (1, 2, …) o 0 si no está elegida. */
  position: number
  /** Ya se eligieron todas las que permite la inmobiliaria. */
  full: boolean
  max: number
  onToggle: () => void
}

/**
 * Casilla «Enviar por WhatsApp» de una foto o video de la galería: botón con estado
 * (`aria-pressed`), visible siempre en móvil y con el número de envío cuando está elegida.
 */
export function WhatsappToggle({
  choice,
  name,
  disabled,
}: {
  choice: WhatsappChoice
  name: string
  disabled?: boolean
}) {
  const on = choice.position > 0
  const blocked = !on && choice.full
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={choice.onToggle}
      disabled={disabled || blocked}
      title={
        blocked
          ? `Ya elegiste ${choice.max} de ${choice.max}: quita una para elegir esta`
          : on
            ? `Se envía en el lugar ${choice.position}. Toca para quitarla`
            : 'Enviar por WhatsApp'
      }
      aria-label={
        on
          ? `Enviar ${name} por WhatsApp: elegida, lugar ${choice.position}`
          : `Enviar ${name} por WhatsApp`
      }
      className={cn(
        'absolute top-2 right-2 z-20 inline-flex h-7 min-w-7 items-center justify-center gap-1 rounded-full px-2 font-semibold text-[0.7rem] shadow-sm ring-1 backdrop-blur-sm transition-[background-color,color,scale] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white active:scale-95 motion-reduce:transition-none',
        on
          ? 'bg-success text-success-foreground ring-success/60'
          : 'bg-black/45 text-white ring-white/25 hover:bg-black/65',
        blocked && 'cursor-not-allowed opacity-60',
      )}
    >
      {on ? (
        <>
          <Check className="size-3.5" aria-hidden="true" />
          <span className="tabular-nums">{choice.position}</span>
        </>
      ) : (
        <MessageCircle className="size-3.5" aria-hidden="true" />
      )}
      {/* En móvil solo el ícono (o el número): no tapa la insignia de portada. */}
      <span className="max-sm:sr-only">WhatsApp</span>
    </button>
  )
}
