import { PhoneOff } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'

/*
 * Marca discreta «Sin celular» (ficha del lead, cita y chat de la Bandeja). No revela nada:
 * solo dice que NO hay un celular guardado (un rol de solo lectura ve el número enmascarado, no
 * vacío). Explica por qué importa: sin celular el equipo no puede llamar al cliente.
 */

export const NO_PHONE_HINT =
  'Este cliente no tiene celular guardado (WhatsApp ocultó su número). El Empleado IA se lo pide al agendar; mientras tanto, escríbele desde el chat.'

/** Versión en línea (sin cápsula) para subtítulos estrechos, como la cabecera del chat. */
export function NoPhoneNote({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 text-warning-foreground dark:text-warning',
        className,
      )}
      title={NO_PHONE_HINT}
    >
      <PhoneOff className="size-3" aria-hidden="true" />
      Sin celular
    </span>
  )
}

export function NoPhoneBadge({
  compact = false,
  className,
}: {
  compact?: boolean
  className?: string
}) {
  return (
    <Badge
      variant="outline"
      className={cn(
        'shrink-0 border-dashed text-muted-foreground',
        compact && 'h-5 px-1.5 text-[0.6875rem]',
        className,
      )}
      title={NO_PHONE_HINT}
    >
      <PhoneOff aria-hidden="true" />
      Sin celular
    </Badge>
  )
}
