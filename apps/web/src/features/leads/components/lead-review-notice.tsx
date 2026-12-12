import { useQuery } from '@tanstack/react-query'
import { ArrowRight, Flag, ShieldQuestion, X } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { fade } from '@/motion/presets'
import { leadReviewCountsQuery } from '../review'
import type { LeadSearch } from '../search'

/*
 * Aviso del listado de leads con lo que espera una decisión del equipo: cierres que sugirió
 * el asistente y "Me interesa" del portal sin verificar. Cada línea aplica su filtro.
 */

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export function LeadReviewNotice({
  search,
  onFilter,
}: {
  search: LeadSearch
  onFilter: (patch: Partial<LeadSearch>) => void
}) {
  const { data } = useQuery(leadReviewCountsQuery())
  const close = search.review === 'close' ? 0 : (data?.closeSuggestions ?? 0)
  const unverified = search.verification === 'unverified' ? 0 : (data?.unverified ?? 0)
  const visible = close > 0 || unverified > 0
  return (
    <AnimatePresence initial={false}>
      {visible && (
        <m.section
          key="review"
          variants={fade}
          initial="hidden"
          animate="visible"
          exit="exit"
          role="status"
          aria-label="Pendientes de revisión"
          className="grid gap-2 rounded-2xl border border-warning/45 bg-warning/10 p-3 text-sm sm:grid-cols-[repeat(auto-fit,minmax(18rem,1fr))] sm:gap-3"
        >
          {close > 0 && (
            <ReviewLine
              icon={<Flag className="size-4" aria-hidden="true" />}
              text={`${plural(close, 'cierre sugerido', 'cierres sugeridos')} por el Empleado IA ${close === 1 ? 'espera' : 'esperan'} tu confirmación`}
              action="Revisar"
              onClick={() => onFilter({ review: 'close', status: undefined })}
            />
          )}
          {unverified > 0 && (
            <ReviewLine
              icon={<ShieldQuestion className="size-4" aria-hidden="true" />}
              text={`${plural(unverified, 'interesado', 'interesados')} del portal sin verificar (no ${unverified === 1 ? 'cuenta' : 'cuentan'} en las métricas)`}
              action="Ver"
              onClick={() => onFilter({ verification: 'unverified' })}
            />
          )}
        </m.section>
      )}
    </AnimatePresence>
  )
}

function ReviewLine({
  icon,
  text,
  action,
  onClick,
}: {
  icon: ReactNode
  text: string
  action: string
  onClick: () => void
}) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-warning/25 text-warning-foreground dark:text-warning">
        {icon}
      </span>
      <p className="min-w-0 flex-1 text-pretty">{text}</p>
      <Button size="sm" variant="ghost" className="shrink-0" onClick={onClick}>
        {action}
        <ArrowRight />
      </Button>
    </div>
  )
}

/**
 * Filtro de revisión activo (lo aplica el aviso o un enlace): chip bajo la barra con su "×".
 * Va en el pie de la barra para no sumar otro selector a una fila que ya está llena.
 */
export function LeadReviewFilterChip({
  search,
  onChange,
}: {
  search: LeadSearch
  onChange: (patch: Partial<LeadSearch>) => void
}) {
  const label =
    search.review === 'close'
      ? 'Con cierre sugerido por el Empleado IA'
      : search.verification === 'unverified'
        ? 'Solo sin verificar'
        : search.verification === 'verified'
          ? 'Solo verificados'
          : null
  if (!label) return null
  return (
    <Button
      size="sm"
      variant="secondary"
      className="rounded-full"
      onClick={() => onChange({ review: undefined, verification: undefined })}
      aria-label={`Quitar filtro: ${label}`}
    >
      {label}
      <X />
    </Button>
  )
}
