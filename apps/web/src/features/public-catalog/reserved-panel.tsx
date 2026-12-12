import { ArrowDown, BookmarkCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** Ancla de «Inmuebles similares» al final de la ficha (`SimilarSection`). */
export const SIMILAR_ANCHOR = 'inmuebles-similares'

/**
 * En la ficha de un inmueble «Reservado» van, en lugar de los botones de contacto
 * (WhatsApp / Llamar), este aviso y el atajo a los similares (que solo muestran inmuebles
 * disponibles).
 * Se puede seguir viendo toda la información y guardarlo.
 */
export function ReservedPanel({ className }: { className?: string }) {
  return (
    <div
      className={cn('grid gap-3 rounded-2xl border border-warning/45 bg-warning/10 p-5', className)}
    >
      <p className="flex items-center gap-2 font-medium font-serif text-xl">
        <BookmarkCheck
          className="size-5 shrink-0 text-warning-foreground dark:text-warning"
          aria-hidden="true"
        />
        Inmueble reservado
      </p>
      <p className="text-pretty text-muted-foreground text-sm leading-relaxed">
        Este inmueble ya tiene una reserva y por ahora no recibe solicitudes de visita. Guárdalo
        para tenerlo a mano o mira otras opciones parecidas.
      </p>
      <Button variant="outline" asChild className="w-full sm:w-fit">
        <a href={`#${SIMILAR_ANCHOR}`}>
          <ArrowDown />
          Ver inmuebles similares
        </a>
      </Button>
    </div>
  )
}
