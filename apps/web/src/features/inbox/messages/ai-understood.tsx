import { hasTranscriptDoubts, splitTranscriptDoubts } from '@inmobiliaria/contracts'
import { Sparkles } from 'lucide-react'
import { useState } from 'react'
import { cn } from '@/lib/utils'

/** A partir de aquí el texto se pliega (unas tres líneas de la burbuja). */
const LONG_TEXT = 180

/**
 * Lo que el Empleado IA entendió de un adjunto del cliente (transcripción de la nota de
 * voz, descripción de la foto o resumen del documento), bajo la burbuja. Solo lo ve el equipo: el
 * cliente nunca lo recibe. Corto se muestra completo; largo queda plegado con «Ver más».
 *
 * Los tramos que la transcripción no entendió («[no se entiende]», «[¿palabra?]») se
 * resaltan, con una nota que lo explica: el equipo sabe qué parte no confiar sin oír el audio.
 */
export function AiUnderstood({
  label,
  text,
  mine,
}: {
  label: string
  text: string
  mine: boolean
}) {
  const long = text.length > LONG_TEXT
  const [open, setOpen] = useState(false)
  const doubts = hasTranscriptDoubts(text)
  return (
    <div
      className={cn(
        // Ancho del adjunto de arriba: no ensancha la burbuja (w-0) y ocupa su columna (min-w-full).
        'grid w-0 min-w-full gap-0.5 rounded-lg px-2 py-1.5 text-xs',
        mine ? 'bg-primary-foreground/12' : 'bg-muted/70',
      )}
    >
      <span
        className={cn(
          'flex flex-wrap items-center gap-x-1 font-medium',
          mine ? 'text-primary-foreground/85' : 'text-muted-foreground',
        )}
      >
        <Sparkles className="size-3 shrink-0" aria-hidden="true" />
        <span>{label}</span>
        <span className="whitespace-nowrap font-normal opacity-80">· solo equipo</span>
      </span>
      <p
        className={cn(
          'whitespace-pre-wrap break-words',
          long && !open && 'line-clamp-3',
          mine ? 'text-primary-foreground/90' : 'text-foreground/90',
        )}
      >
        {doubts
          ? splitTranscriptDoubts(text).map((piece, i) =>
              piece.doubt ? (
                <mark
                  // biome-ignore lint/suspicious/noArrayIndexKey: tramos fijos de un texto que no cambia de orden
                  key={i}
                  title="No se oyó bien"
                  className={cn(
                    'rounded-sm px-0.5 italic [box-decoration-break:clone]',
                    mine
                      ? 'bg-primary-foreground/20 text-primary-foreground'
                      : 'bg-warning/25 text-foreground ring-1 ring-warning/50',
                  )}
                >
                  {piece.text}
                </mark>
              ) : (
                piece.text
              ),
            )
          : text}
      </p>
      {doubts && (
        <span className={cn(mine ? 'text-primary-foreground/80' : 'text-muted-foreground')}>
          Lo resaltado no se oyó bien: el Empleado IA le pregunta al cliente solo esa parte si
          importa.
        </span>
      )}
      {long && (
        <button
          type="button"
          className={cn(
            'justify-self-start font-medium underline-offset-2 hover:underline',
            mine ? 'text-primary-foreground/85' : 'text-primary',
          )}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? 'Ver menos' : 'Ver más'}
        </button>
      )}
    </div>
  )
}
