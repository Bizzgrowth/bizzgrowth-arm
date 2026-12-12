import type { LeadListItem } from '@inmobiliaria/contracts'
import { CalendarX2, Flag, ShieldQuestion } from 'lucide-react'
import { NoPhoneBadge } from '@/components/shared/no-phone-badge'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { STATUS_LABEL } from '../labels'
import { DataRequestBadge } from './data-request-badge'

/*
 * Marcas de revisión humana en tarjetas, filas y detalle del lead.
 *  - "Sin verificar": "Me interesa" del portal sin señal real (no cuenta en las métricas).
 *  - "Cierre sugerido": el asistente cree que ganó/perdió; el equipo lo confirma o descarta.
 */

export function UnverifiedBadge({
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
        'border-dashed text-muted-foreground',
        compact && 'h-5 px-1.5 text-[0.6875rem]',
        className,
      )}
      title='Llegó por "Me interesa" del portal y aún no hay señal real (respuesta por WhatsApp, cita confirmada o validación de un asesor). No cuenta en las métricas.'
    >
      <ShieldQuestion aria-hidden="true" />
      Sin verificar
    </Badge>
  )
}

export function CloseSuggestionBadge({
  lead,
  compact = false,
  className,
}: {
  lead: Pick<LeadListItem, 'closeSuggestion'>
  compact?: boolean
  className?: string
}) {
  const s = lead.closeSuggestion
  if (!s) return null
  return (
    <Badge
      variant="warning"
      className={cn(compact && 'h-5 px-1.5 text-[0.6875rem]', className)}
      title="El Empleado IA sugiere cerrar este cliente. Revísalo en el detalle: confirma o descarta."
    >
      <Flag aria-hidden="true" />
      {compact ? 'Cierre sugerido' : `Sugiere: ${STATUS_LABEL[s.suggestedStatus]}`}
    </Badge>
  )
}

/**
 * «2 inasistencias» (o las que sean) cuando el cliente llega al tope del nodo
 * Recordatorios (`no_show_alert_after`, calculado en la API, no guardado).
 */
export function NoShowBadge({
  lead,
  compact = false,
}: {
  lead: Pick<LeadListItem, 'noShowCount' | 'noShowAlert'>
  compact?: boolean
}) {
  if (!lead.noShowAlert) return null
  return (
    <Badge
      variant="destructive"
      className={cn(compact && 'h-5 px-1.5 text-[0.6875rem]')}
      title="No asistió a varias visitas: confirma por teléfono antes de agendarle otra."
    >
      <CalendarX2 aria-hidden="true" />
      {lead.noShowCount} inasistencias
    </Badge>
  )
}

/** Las marcas juntas (lo que aplique): también la leyenda de reclamo/consulta en trámite. */
export function LeadReviewBadges({
  lead,
  compact = false,
}: {
  lead: Pick<LeadListItem, 'verified' | 'closeSuggestion' | 'dataRequest'> &
    Partial<Pick<LeadListItem, 'noShowCount' | 'noShowAlert' | 'phone'>>
  compact?: boolean
}) {
  return (
    <>
      {!lead.verified && <UnverifiedBadge compact={compact} />}
      {lead.phone === null && <NoPhoneBadge compact={compact} />}
      <NoShowBadge
        lead={{ noShowCount: lead.noShowCount ?? 0, noShowAlert: lead.noShowAlert ?? false }}
        compact={compact}
      />
      <CloseSuggestionBadge lead={lead} compact={compact} />
      <DataRequestBadge lead={lead} compact={compact} />
    </>
  )
}
