import type { LeadHandledBy } from '@inmobiliaria/contracts'
import { UserRound, Users } from 'lucide-react'
import { EmployeeIaIcon } from '@/components/shared/employee-ia-icon'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { handledByChip, handledByTitle } from '../activity-labels'

const ICON = { ai: EmployeeIaIcon, human: UserRound, mixed: Users } as const

/**
 * Chip «Atiende: Empleado IA» / «Atiende: Ana» / «Atienden: Empleado IA y Ana» de la
 * tarjeta y la fila (quién respondió de verdad, no quién abrió el chat). El detalle con la
 * proporción va en el `title` y en la ficha.
 */
export function HandledByChip({
  handledBy,
  className,
}: {
  handledBy: LeadHandledBy
  className?: string
}) {
  const Icon = ICON[handledBy.kind]
  return (
    <Badge
      variant={handledBy.kind === 'human' ? 'secondary' : 'soft'}
      title={handledByTitle(handledBy)}
      data-handled-by={handledBy.kind}
      className={cn('max-w-full', className)}
    >
      <Icon aria-hidden="true" />
      <span className="truncate">{handledByChip(handledBy)}</span>
    </Badge>
  )
}
