import { Gauge } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'

/**
 * Marca discreta de un lead creado por el asistente cuando el mes ya había superado el límite
 * de leads del plan: el lead se registra igual y cuenta en Configuración → Facturación.
 */
export function OverPlanBadge({
  compact = false,
  className,
}: {
  compact?: boolean
  className?: string
}) {
  return (
    <Badge
      variant="outline"
      className={cn('text-muted-foreground', compact && 'h-5 px-1.5', className)}
      title="Llegó por WhatsApp con el límite de leads del mes ya superado. Se registró igual; amplía tu plan en Configuración → Facturación."
    >
      <Gauge aria-hidden="true" />
      Fuera de plan
    </Badge>
  )
}
