import { Check } from 'lucide-react'
import { m } from 'motion/react'
import { cn } from '@/lib/utils'
import { spring } from '@/motion/presets'

export type WizardStep = 'file' | 'mapping' | 'review' | 'result'

const STEPS: { id: WizardStep; label: string }[] = [
  { id: 'file', label: 'Archivo' },
  { id: 'mapping', label: 'Columnas' },
  { id: 'review', label: 'Revisión' },
  { id: 'result', label: 'Importación' },
]

/**
 * Indicador de pasos (el actual con `aria-current="step"`). En móvil, números y debajo el nombre
 * del paso actual. `complete`: la importación terminó (todos los pasos quedan marcados).
 */
export function WizardSteps({
  current,
  complete = false,
}: {
  current: WizardStep
  complete?: boolean
}) {
  const at = STEPS.findIndex((s) => s.id === current)
  const index = complete ? STEPS.length : at
  return (
    <nav aria-label="Pasos de la importación" className="grid gap-2">
      <ol className="flex items-center gap-2">
        {STEPS.map((s, i) => (
          <li key={s.id} className="flex flex-1 items-center gap-2 last:flex-none">
            <span
              className={cn(
                'relative flex size-8 shrink-0 items-center justify-center rounded-full border font-semibold text-xs transition-colors duration-300',
                i < index && 'border-primary bg-primary text-primary-foreground',
                i === index && 'border-primary bg-card text-primary',
                i > index && 'bg-card text-muted-foreground',
              )}
              aria-current={i === index ? 'step' : undefined}
            >
              {i < index ? (
                <Check className="size-3.5" strokeWidth={3} aria-hidden="true" />
              ) : (
                i + 1
              )}
              {i === index && (
                <m.span
                  layoutId="import-step-ring"
                  transition={spring.snappy}
                  className="absolute -inset-1 rounded-full border-2 border-primary/30"
                />
              )}
              <span className="sr-only">
                {s.label}
                {i < index ? ' (listo)' : ''}
              </span>
            </span>
            <span
              aria-hidden="true"
              className={cn(
                'hidden truncate font-medium text-sm sm:inline',
                i === index ? 'text-foreground' : 'text-muted-foreground',
              )}
            >
              {s.label}
            </span>
            {i < STEPS.length - 1 && (
              <span
                aria-hidden="true"
                className={cn(
                  'h-px min-w-4 flex-1 transition-colors duration-500',
                  i < index ? 'bg-primary/60' : 'bg-border',
                )}
              />
            )}
          </li>
        ))}
      </ol>
      <p className="text-muted-foreground text-xs sm:hidden" aria-hidden="true">
        Paso {at + 1} de {STEPS.length} · {STEPS[at]?.label}
      </p>
    </nav>
  )
}
