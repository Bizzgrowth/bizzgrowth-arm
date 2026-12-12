import type { LeadScoreBreakdown } from '@inmobiliaria/contracts'
import { m } from 'motion/react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { cn } from '@/lib/utils'
import { ease } from '@/motion/presets'
import { scoreLevel, scoreTone } from '../labels'

/** Topes de cada parte: los mismos de la API (`apps/api/src/modules/leads/score.ts`), suman 100. */
export const SCORE_PARTS: { key: keyof LeadScoreBreakdown['parts']; label: string; max: number }[] =
  [
    { key: 'stage', label: 'Etapa del embudo', max: 20 },
    { key: 'propertyViews', label: 'Propiedades vistas', max: 15 },
    { key: 'appointments', label: 'Citas', max: 20 },
    { key: 'profile', label: 'Perfil completo', max: 35 },
    { key: 'recency', label: 'Contacto reciente', max: 10 },
  ]

/**
 * Puntaje del lead: el número grande es el GUARDADO (`lead.score`, el mismo de la lista, los
 * filtros y el dashboard; lo ajustan el asistente o el asesor). Debajo, el cálculo de apoyo de la
 * API según su actividad, con su desglose (barras con `scaleX`, sin animar ancho).
 */
export function LeadScoreCard({
  value,
  computed,
}: {
  value: number
  computed: LeadScoreBreakdown
}) {
  const score = { value, label: scoreLevel(value) }
  return (
    <Card>
      <CardHeader className="grid-cols-[1fr_auto] items-center">
        <CardTitle>Puntaje</CardTitle>
        <span
          className={cn(
            'row-span-2 rounded-xl px-3 py-1.5 text-center font-bold font-display text-2xl tabular-nums',
            scoreTone(score.value),
          )}
        >
          {score.value}
          <span className="block font-medium font-sans text-[0.6875rem] leading-none">
            {score.label}
          </span>
        </span>
      </CardHeader>
      <CardContent>
        <p className="mb-3 text-muted-foreground text-xs">
          Según su actividad:{' '}
          <span className="font-medium text-foreground tabular-nums">{computed.value}/100</span>
        </p>
        <dl className="grid gap-3">
          {SCORE_PARTS.map((p, i) => {
            const value = computed.parts[p.key]
            const ratio = Math.max(0, Math.min(1, value / p.max))
            return (
              // Solo dt/dd dentro del grupo (estructura válida de <dl>); la barra es un dd decorativo.
              <div
                key={p.key}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1.5 text-xs"
              >
                <dt className="text-muted-foreground">{p.label}</dt>
                <dd className="font-medium tabular-nums">
                  {value}/{p.max}
                </dd>
                <dd
                  className="col-span-2 h-1.5 overflow-hidden rounded-full bg-muted"
                  aria-hidden="true"
                >
                  <m.div
                    className="h-full origin-left rounded-full bg-primary"
                    initial={{ scaleX: 0 }}
                    animate={{ scaleX: ratio }}
                    transition={{ duration: 0.7, delay: 0.1 + i * 0.06, ease: ease.outExpo }}
                  />
                </dd>
              </div>
            )
          })}
        </dl>
      </CardContent>
    </Card>
  )
}
