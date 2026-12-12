import { useQuery } from '@tanstack/react-query'
import { ArrowRight, ClipboardCheck } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { Button } from '@/components/ui/button'
import { fade } from '@/motion/presets'
import { appointmentPendingOutcomeQuery } from '../queries'
import type { AppointmentSearch } from '../search'
import { OPEN_STATUSES } from '../status'

/*
 * Aviso de la lista de citas: visitas de días anteriores que siguen "agendadas" o "confirmadas"
 * (nadie registró si se hicieron). "Revisarlas" aplica justo ese filtro en «Anteriores».
 */

/** El filtro que aplica el aviso ya está puesto (no se repite el aviso encima de su lista). */
export function isPendingOutcomeFilter(search: AppointmentSearch): boolean {
  const s = search.status ?? []
  return (
    search.when === 'past' &&
    s.length === OPEN_STATUSES.length &&
    OPEN_STATUSES.every((x) => s.includes(x))
  )
}

export function PendingOutcomeNotice({
  search,
  onFilter,
}: {
  search: AppointmentSearch
  onFilter: (patch: Partial<AppointmentSearch>) => void
}) {
  const { data: count = 0 } = useQuery(appointmentPendingOutcomeQuery())
  const visible = count > 0 && !isPendingOutcomeFilter(search)
  const one = count === 1
  return (
    <AnimatePresence initial={false}>
      {visible && (
        <m.section
          key="pending-outcome"
          variants={fade}
          initial="hidden"
          animate="visible"
          exit="exit"
          role="status"
          aria-label="Visitas sin resultado"
          className="flex min-w-0 items-center gap-3 rounded-2xl border border-warning/45 bg-warning/10 p-3 text-sm"
        >
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-warning/25 text-warning-foreground dark:text-warning">
            <ClipboardCheck className="size-4" aria-hidden="true" />
          </span>
          <p className="min-w-0 flex-1 text-pretty">
            {one ? '1 visita' : `${count} visitas`} de días anteriores {one ? 'sigue' : 'siguen'}{' '}
            sin resultado: marca si se {one ? 'realizó' : 'realizaron'} o si el cliente no asistió.
          </p>
          <Button
            size="sm"
            variant="ghost"
            className="shrink-0"
            onClick={() =>
              onFilter({ when: 'past', status: [...OPEN_STATUSES], from: undefined, to: undefined })
            }
          >
            Revisarlas
            <ArrowRight />
          </Button>
        </m.section>
      )}
    </AnimatePresence>
  )
}
