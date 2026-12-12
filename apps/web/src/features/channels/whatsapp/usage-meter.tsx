import { m } from 'motion/react'
import { cn } from '@/lib/utils'
import { ease } from '@/motion/presets'
import { usageLabel } from './copy'

const SLOT_KEYS = Array.from({ length: 10 }, (_, i) => `cupo-${i + 1}`)

/** NÃºmeros usados / permitidos ("1 de 2 nÃºmeros") con una barra por cupo (hasta 10 se dibujan). */
export function UsageMeter({ used, limit }: { used: number; limit: number }) {
  const full = used >= limit
  const slots = Math.min(limit, 10)
  return (
    <div className="grid min-w-36 gap-1.5" title="NÃºmeros de WhatsApp vigentes de tu inmobiliaria">
      <p className="flex items-baseline justify-between gap-3 text-xs">
        <span className="text-muted-foreground">Bandejas</span>
        <span
          className={cn(
            'font-semibold tabular-nums',
            full && 'text-warning-foreground dark:text-warning',
          )}
        >
          {usageLabel({ numbersUsed: used, numbersLimit: limit })}
        </span>
      </p>
      <meter
        className="sr-only"
        aria-label="Números de WhatsApp en uso"
        min={0}
        max={limit}
        value={used}
      >
        {usageLabel({ numbersUsed: used, numbersLimit: limit })}
      </meter>
      <div className="flex gap-1" aria-hidden="true">
        {SLOT_KEYS.slice(0, slots).map((key, i) => (
          <span key={key} className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
            {i < used && (
              <m.span
                className={cn('block h-full rounded-full', full ? 'bg-warning' : 'bg-primary')}
                initial={{ scaleX: 0 }}
                animate={{ scaleX: 1 }}
                style={{ originX: 0 }}
                transition={{ duration: 0.5, delay: i * 0.06, ease: ease.outExpo }}
              />
            )}
          </span>
        ))}
      </div>
    </div>
  )
}
