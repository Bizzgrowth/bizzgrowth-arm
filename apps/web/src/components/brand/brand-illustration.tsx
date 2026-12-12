import { m } from 'motion/react'
import { cn } from '@/lib/utils'
import { INK_CLASSES } from './brand-ink'
import { ISOTIPO_BBOX, ISOTIPO_PARTS } from './geometry'

const [x0, y0, x1, y1] = ISOTIPO_BBOX
const PAD = 10
const VIEWBOX = `${x0 - PAD} ${y0 - PAD} ${x1 - x0 + PAD * 2} ${y1 - y0 + PAD * 2}`
const EASE = [0.65, 0, 0.35, 1] as const
/** Trazo de plano: mismo color que la pieza, sin relleno. */
const STROKE: Record<string, string> = {
  navy: 'stroke-[#1c3259] dark:stroke-white',
  green: 'stroke-[#4a866e] dark:stroke-[#7dc2a5]',
  gray: 'stroke-[#86868f] dark:stroke-[#a3a3ad]',
}

/**
 * Ilustración de marca para 404, errores y estados vacíos: el edificio de la marca se dibuja como un
 * plano (contorno) y luego se rellena con sus colores.
 * - `not-found`: un punto verde junto a la base (la «dirección» que no está).
 * - `error`: aviso (signo de exclamación) en una insignia azul de marca junto a la torre.
 * Solo `transform`/`opacity`/trazo; `motion` respeta `prefers-reduced-motion` del sistema.
 */
export function BrandIllustration({
  variant = 'not-found',
  className,
}: {
  variant?: 'not-found' | 'error'
  className?: string
}) {
  const isError = variant === 'error'
  const fill = INK_CLASSES.color
  return (
    <div className={cn('relative grid size-44 place-items-center', className)} aria-hidden="true">
      {/* Halo y retícula de plano, muy sutiles. */}
      <div className="absolute inset-0 rounded-full bg-[radial-gradient(circle,color-mix(in_oklch,#4a866e_16%,transparent),transparent_66%)]" />
      <div className="absolute inset-6 rounded-full border border-[#1c3259]/10 dark:border-white/10" />
      <m.svg
        viewBox={VIEWBOX}
        className="relative h-[62%] w-auto overflow-visible"
        initial={{ y: 6, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
      >
        {ISOTIPO_PARTS.map((p) => (
          <m.path
            key={`fill-${p.ink}`}
            d={p.d}
            fillRule="evenodd"
            className={fill[p.ink]}
            initial={{ fillOpacity: 0 }}
            animate={{ fillOpacity: 1 }}
            transition={{ duration: 0.6, ease: EASE, delay: 0.95 }}
          />
        ))}
        {ISOTIPO_PARTS.map((p) => (
          <m.path
            key={`plano-${p.ink}`}
            d={p.d}
            fill="none"
            className={STROKE[p.ink]}
            strokeWidth={1.2}
            strokeLinejoin="round"
            initial={{ pathLength: 0, opacity: 1 }}
            animate={{ pathLength: 1, opacity: 0 }}
            transition={{
              pathLength: { duration: 1.1, ease: EASE, delay: 0.1 },
              opacity: { duration: 0.4, delay: 1.3 },
            }}
          />
        ))}
        {isError ? (
          <m.g
            initial={{ scale: 0, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: 'spring', stiffness: 380, damping: 18, delay: 1.2 }}
            style={{ transformOrigin: `${x1 - 6}px ${y0 + 16}px` }}
          >
            <circle cx={x1 - 6} cy={y0 + 16} r={13} className="fill-[#1c3259] dark:fill-white" />
            <rect
              x={x1 - 8}
              y={y0 + 7}
              width={4}
              height={11}
              rx={2}
              className="fill-white dark:fill-[#1c3259]"
            />
            <circle cx={x1 - 6} cy={y0 + 23} r={2.2} className="fill-white dark:fill-[#1c3259]" />
          </m.g>
        ) : (
          <m.circle
            cx={x1 - 4}
            cy={y1 - 14}
            r={4.5}
            className="fill-[#4a866e] dark:fill-[#7dc2a5]"
            initial={{ scale: 0, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: 'spring', stiffness: 300, damping: 14, delay: 1.25 }}
          />
        )}
      </m.svg>
    </div>
  )
}
