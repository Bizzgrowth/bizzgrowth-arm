import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { BrandLogo } from './brand-logo'
import { ISOTIPO_BBOX, ISOTIPO_PARTS } from './geometry'

/**
 * Fotos del banner (copias optimizadas de fotos del seed, Unsplash License; ver
 * `public/brand/CREDITOS.md`). Se generan con `node apps/web/scripts/brand/brand-assets.ts`.
 * `focus` = `object-position` para que el recorte en móvil conserve lo importante.
 */
export const BRAND_BANNER_PHOTOS = {
  'medellin-noche': {
    widths: [640, 960, 1280, 1600],
    ratio: 1600 / 1060,
    focus: '70% 60%',
    alt: 'Medellín de noche desde las montañas, con la ciudad iluminada',
  },
  'medellin-dia': {
    widths: [640, 960, 1280, 1600],
    ratio: 1600 / 1067,
    focus: '55% 70%',
    alt: 'Edificios residenciales de Medellín al pie de las montañas',
  },
  'torre-atardecer': {
    widths: [640, 960, 1280],
    ratio: 1280 / 854,
    focus: '62% 50%',
    alt: 'Torre de apartamentos con balcones al atardecer',
  },
} as const

export type BrandBannerPhoto = keyof typeof BRAND_BANNER_PHOTOS

const srcSet = (photo: BrandBannerPhoto, ext: 'avif' | 'webp') =>
  BRAND_BANNER_PHOTOS[photo].widths
    .map((w) => `/brand/banner/${photo}-${w}.${ext} ${w}w`)
    .join(', ')

/**
 * Foto del banner con `<picture>` (AVIF → WebP), `srcset` por ancho y prioridad de carga.
 * Pensada para ser el LCP: `priority` pone `fetchpriority="high"` y carga inmediata.
 */
export function BrandBannerImage({
  photo = 'medellin-noche',
  priority = false,
  sizes = '100vw',
  alt,
  className,
}: {
  photo?: BrandBannerPhoto
  priority?: boolean
  sizes?: string
  /** Texto alternativo; vacío (`''`) si la foto es solo decorativa. */
  alt?: string
  className?: string
}) {
  const p = BRAND_BANNER_PHOTOS[photo]
  const largest = p.widths[p.widths.length - 1] ?? 1280
  return (
    <picture>
      <source type="image/avif" srcSet={srcSet(photo, 'avif')} sizes={sizes} />
      <source type="image/webp" srcSet={srcSet(photo, 'webp')} sizes={sizes} />
      <img
        src={`/brand/banner/${photo}-${largest}.webp`}
        alt={alt ?? p.alt}
        width={largest}
        height={Math.round(largest / p.ratio)}
        sizes={sizes}
        loading={priority ? 'eager' : 'lazy'}
        fetchPriority={priority ? 'high' : 'auto'}
        decoding={priority ? 'sync' : 'async'}
        className={cn('size-full object-cover', className)}
        style={{ objectPosition: p.focus }}
      />
    </picture>
  )
}

const [ix0, iy0, ix1, iy1] = ISOTIPO_BBOX
const ART_PAD = 2

/**
 * Capa decorativa de marca para poner SOBRE una foto: el contorno del edificio de la marca a gran
 * escala, en línea fina verde claro (como un plano), recortado por el borde, y un filete horizontal. No intercepta
 * clics ni se anuncia a lectores de pantalla. Va dentro de un contenedor `relative`.
 */
export function BrandHeroArt({
  side = 'right',
  className,
}: {
  /** Lado donde se ancla el símbolo. */
  side?: 'left' | 'right'
  className?: string
}) {
  return (
    <div
      aria-hidden="true"
      className={cn('pointer-events-none absolute inset-0 overflow-hidden', className)}
    >
      <svg
        viewBox={`${ix0 - ART_PAD} ${iy0 - ART_PAD} ${ix1 - ix0 + ART_PAD * 2} ${iy1 - iy0 + ART_PAD * 2}`}
        className={cn(
          'absolute top-[34%] h-[80%] w-auto opacity-35 sm:top-[6%] sm:h-[124%] sm:opacity-60',
          side === 'right' ? '-right-[30%] sm:-right-[6%]' : '-left-[30%] sm:-left-[6%]',
        )}
        preserveAspectRatio="xMidYMin meet"
        aria-hidden="true"
        focusable="false"
      >
        {ISOTIPO_PARTS.map((p) => (
          <path
            key={p.ink}
            d={p.d}
            fill="none"
            stroke="#7dc2a5"
            strokeOpacity="0.55"
            strokeWidth="1"
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </svg>
      <div
        className={cn(
          'absolute bottom-0 h-px w-2/5 bg-gradient-to-r from-transparent via-[#7dc2a5]/50 to-transparent',
          side === 'right' ? 'right-0' : 'left-0',
        )}
      />
    </div>
  )
}

export interface BrandBannerProps {
  photo?: BrandBannerPhoto
  /** Línea corta sobre el titular (mayúsculas espaciadas, verde claro). */
  eyebrow?: ReactNode
  /** Titular en serif editorial. Por defecto: «Inmuebles en venta y arriendo en Colombia». */
  title?: ReactNode
  subtitle?: ReactNode
  /** Contenido bajo los textos (p. ej. el buscador del portal). */
  children?: ReactNode
  /** Muestra el imagotipo arriba del texto (por defecto sí). */
  showLogo?: boolean
  /** Alto: `md` (franja), `lg` (portada) o `screen` (pantalla completa menos la cabecera). */
  height?: 'md' | 'lg' | 'screen'
  /** Foto como LCP de la página (carga prioritaria). Por defecto sí. */
  priority?: boolean
  /** Nivel del titular (por defecto `h1`). */
  as?: 'h1' | 'h2'
  className?: string
}

const HEIGHTS = {
  md: 'min-h-[22rem] sm:min-h-[26rem]',
  lg: 'min-h-[30rem] sm:min-h-[36rem] lg:min-h-[40rem]',
  screen: 'min-h-[calc(100svh-4rem)]',
} as const

/**
 * Banner editorial de marca: foto a sangre, velo Noche, edificio en línea de plano, logo en
 * negativo, titular serif y espacio para el buscador. Sin JavaScript propio (solo CSS), la foto es
 * el LCP con `srcset` AVIF/WebP. Respeta `prefers-reduced-motion` (sin animaciones si se pide).
 */
export function BrandBanner({
  photo = 'medellin-noche',
  eyebrow = 'Venta y arriendo · Colombia',
  title = 'Inmuebles en venta y arriendo en Colombia',
  subtitle,
  children,
  showLogo = true,
  height = 'lg',
  priority = true,
  as: Heading = 'h1',
  className,
}: BrandBannerProps) {
  return (
    <section
      className={cn(
        'relative isolate flex overflow-hidden bg-[#0a152a] text-white',
        HEIGHTS[height],
        className,
      )}
    >
      <div className="absolute inset-0 -z-10">
        <BrandBannerImage photo={photo} priority={priority} alt="" />
      </div>
      {/* Velo: legibilidad AA del texto blanco en cualquier recorte. */}
      <div className="absolute inset-0 -z-10 bg-[linear-gradient(90deg,rgb(10_21_42/0.92)_0%,rgb(10_21_42/0.74)_42%,rgb(10_21_42/0.2)_100%)] max-sm:bg-[linear-gradient(180deg,rgb(10_21_42/0.55)_0%,rgb(10_21_42/0.82)_55%,rgb(10_21_42/0.94)_100%)]" />
      <div className="absolute inset-x-0 bottom-0 -z-10 h-1/3 bg-gradient-to-t from-[#0a152a]/70 to-transparent" />
      <BrandHeroArt className="-z-10" />

      <div className="mx-auto flex w-full max-w-[100rem] flex-col justify-end gap-6 px-4 pt-24 pb-10 sm:justify-center sm:px-8 sm:py-16 lg:px-12">
        <div className="max-w-2xl motion-safe:animate-[rise-in_0.9s_cubic-bezier(0.16,1,0.3,1)_0.1s_both]">
          {showLogo && (
            <BrandLogo
              variant="dark"
              layout="horizontal"
              size={72}
              className="mb-8 sm:mb-10 sm:h-24 sm:w-auto"
            />
          )}
          {eyebrow && (
            <p className="mb-4 flex items-center gap-3 font-medium text-[#7dc2a5] text-xs uppercase tracking-[0.22em]">
              <span aria-hidden="true" className="h-px w-8 bg-[#4a866e]" />
              {eyebrow}
            </p>
          )}
          <Heading className="text-balance font-serif text-[2.5rem] leading-[1.05] tracking-[-0.01em] sm:text-6xl lg:text-7xl">
            {title}
          </Heading>
          {subtitle && (
            <p className="mt-5 max-w-xl text-pretty text-base text-white/80 leading-relaxed sm:text-lg">
              {subtitle}
            </p>
          )}
        </div>
        {children && (
          <div className="w-full max-w-4xl motion-safe:animate-[rise-in_0.9s_cubic-bezier(0.16,1,0.3,1)_0.25s_both]">
            {children}
          </div>
        )}
      </div>
    </section>
  )
}
