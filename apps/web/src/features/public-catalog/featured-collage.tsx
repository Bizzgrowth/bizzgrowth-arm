import { MapPin, Sparkles } from 'lucide-react'
import { AnimatePresence, m, useIsPresent, useReducedMotion } from 'motion/react'
import { useEffect, useState } from 'react'
import { OPERATION_LABELS } from '@/lib/labels'
import { IMAGE_SIZES, srcSetOf } from '@/lib/responsive-image'
import { cn } from '@/lib/utils'
import { ease } from '@/motion/presets'
import type { PublicListItem } from './api'
import { displayPrice } from './format'

/**
 * Textos de la tarjeta del FRENTE (operación, precio, título, zona). Las de atrás son decorativas
 * (solo la foto) y la que sale los oculta al empezar a salir: con el fundido de entrada/salida el
 * texto quedaba casi transparente y la auditoría de contraste lo marcaba.
 */
function CardDetails({
  slug,
  p,
  price,
}: {
  slug: string
  p: PublicListItem
  price: ReturnType<typeof displayPrice>
}) {
  const present = useIsPresent()
  if (!present) return null
  return (
    <>
      <div className="absolute top-4 left-4 flex gap-1.5">
        <span className="rounded-full bg-black/45 px-2.5 py-0.5 font-medium text-white text-xs backdrop-blur-md">
          {OPERATION_LABELS[p.operationType]}
        </span>
        {p.isFeatured && (
          <span className="inline-flex items-center gap-1 rounded-full bg-gold px-2.5 py-0.5 font-medium text-gold-foreground text-xs">
            <Sparkles className="size-3" aria-hidden="true" />
            Destacado
          </span>
        )}
      </div>
      <div className="content-in absolute inset-x-0 bottom-0 grid gap-1 p-5 text-white">
        <p className="font-medium font-serif text-[1.65rem] leading-tight tabular-nums">
          {price.amount}
          {price.suffix && (
            <span className="font-medium text-sm text-white/80">{price.suffix}</span>
          )}
        </p>
        <a
          href={`/p/${encodeURIComponent(slug)}/propiedades/${encodeURIComponent(p.id)}`}
          className="line-clamp-1 font-medium outline-none after:absolute after:inset-0 hover:underline focus-visible:underline"
        >
          {p.title}
        </a>
        <p className="flex items-center gap-1 text-sm text-white/75">
          <MapPin className="size-3.5" aria-hidden="true" />
          {[p.zone, p.city].filter(Boolean).join(', ')}
        </p>
      </div>
    </>
  )
}

/** Clases de la tarjeta y de su foto: las MISMAS en el collage y en su esqueleto. */
const CARD_CLASS =
  'absolute w-[19rem] overflow-hidden rounded-3xl border border-white/15 bg-white/10 shadow-2xl ring-1 ring-black/10 backdrop-blur-sm xl:w-[21rem]'
const CARD_GRADIENT = 'absolute inset-0 bg-gradient-to-t from-black/75 via-black/10 to-transparent'

/**
 * Esqueleto del collage para el documento de `/p/:slug`: la tarjeta del frente con
 * la misma geometría que la de React (ancho, 4:5, giro de −3°) y el hueco `collage` donde la
 * API pone su foto. Así la LCP de escritorio se pinta sin esperar a JS y, al montar React, su
 * foto mide igual (no hay una LCP nueva y tardía).
 */
export function CollageShell() {
  return (
    <div className="relative h-[26rem] w-full">
      <div className="absolute inset-0 flex items-center justify-center">
        <div className={CARD_CLASS} style={{ transform: `rotate(${SLOTS[0].rotate}deg)` }}>
          <div className="relative aspect-[4/5]">
            <span data-ssr-slot="collage" hidden />
            <div className={CARD_GRADIENT} />
          </div>
        </div>
      </div>
    </div>
  )
}

/** Posición de cada tarjeta en la pila (0 = al frente). Solo transform/opacity. */
const SLOTS = [
  { x: 0, y: 0, rotate: -3, scale: 1, opacity: 1, zIndex: 30 },
  { x: 92, y: -46, rotate: 6, scale: 0.86, opacity: 0.95, zIndex: 20 },
  { x: -84, y: 58, rotate: -9, scale: 0.8, opacity: 0.9, zIndex: 10 },
] as const

const CYCLE_MS = 4200

/**
 * Collage animado de propiedades destacadas (lado derecho del hero, tarea 5.4): tres tarjetas
 * apiladas e inclinadas que flotan y rotan cada ~4 s. Se pausa al pasar el ratón/enfocar y con
 * movimiento reducido queda estático.
 */
export function FeaturedCollage({
  slug,
  items,
  showPrices,
  className,
}: {
  slug: string
  items: PublicListItem[]
  showPrices: boolean
  className?: string
}) {
  const reduce = useReducedMotion()
  const [offset, setOffset] = useState(0)
  const [paused, setPaused] = useState(false)

  useEffect(() => {
    if (reduce || paused || items.length < 2) return
    const t = setInterval(() => setOffset((o) => (o + 1) % items.length), CYCLE_MS)
    return () => clearInterval(t)
  }, [reduce, paused, items.length])

  if (items.length === 0) return null
  const visible = Array.from(
    { length: Math.min(SLOTS.length, items.length) },
    (_, i) => items[(offset + i) % items.length] as PublicListItem,
  )

  return (
    <section
      aria-roledescription="carrusel"
      aria-label="Inmuebles destacados"
      className={cn('relative h-[26rem] w-full', className)}
      onPointerEnter={() => setPaused(true)}
      onPointerLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <m.div
        className="absolute inset-0 flex items-center justify-center"
        animate={reduce ? undefined : { y: [0, -10, 0] }}
        transition={{ duration: 6, repeat: Number.POSITIVE_INFINITY, ease: 'easeInOut' }}
      >
        <AnimatePresence initial={false}>
          {visible.map((p, i) => {
            const slot = SLOTS[i] ?? SLOTS[2]
            const price = displayPrice(p, showPrices)
            const front = i === 0
            return (
              <m.div
                key={p.id}
                initial={{ opacity: 0, scale: 0.7, x: -120, y: 80, rotate: -14 }}
                animate={{
                  x: slot.x,
                  y: slot.y,
                  rotate: slot.rotate,
                  scale: slot.scale,
                  opacity: slot.opacity,
                }}
                exit={{ opacity: 0, scale: 0.9, x: 160, y: -60, rotate: 12 }}
                transition={{ duration: 0.9, ease: ease.outExpo }}
                style={{ zIndex: slot.zIndex }}
                aria-hidden={front ? undefined : true}
                className={CARD_CLASS}
              >
                <div className="relative aspect-[4/5]">
                  <img
                    src={
                      p.coverVariants.length > 0 ? p.images[0] : (p.coverThumbUrl ?? p.images[0])
                    }
                    srcSet={srcSetOf(p.coverVariants)}
                    sizes={IMAGE_SIZES.collage}
                    alt=""
                    className="size-full object-cover"
                    // El collage solo se monta en escritorio (`useWide`): la tarjeta del frente
                    // es la LCP de esa vista y se pide ya, con prioridad alta; las de atrás, diferidas.
                    loading={front ? 'eager' : 'lazy'}
                    fetchPriority={front ? 'high' : 'low'}
                    decoding="async"
                  />
                  <div className={CARD_GRADIENT} />
                  {front && <CardDetails slug={slug} p={p} price={price} />}
                </div>
              </m.div>
            )
          })}
        </AnimatePresence>
      </m.div>
      {items.length > 1 && (
        // Cada punto es un objetivo de 24 × 24 px (WCAG 2.5.8) con la marca visible pequeña dentro.
        <div className="absolute inset-x-0 -bottom-4 flex justify-center">
          {items.map((p, i) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setOffset(i)}
              aria-label={`Ver destacado ${i + 1} de ${items.length}`}
              aria-current={i === offset || undefined}
              className="group grid h-6 min-w-6 place-items-center rounded-full px-0.5 outline-none focus-visible:ring-2 focus-visible:ring-white/70"
            >
              <span
                aria-hidden="true"
                className={cn(
                  'block h-1.5 rounded-full transition-[width,background-color] duration-300',
                  i === offset ? 'w-6 bg-white' : 'w-1.5 bg-white/45 group-hover:bg-white/70',
                )}
              />
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
