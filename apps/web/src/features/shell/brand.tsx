import { BrandIsotipo } from '@/components/brand'
import { cn } from '@/lib/utils'

/**
 * Marca de la app: el logo del tenant si lo subió; si no, el isotipo de Bizzgrowth ARM.
 * Se mantiene esta API (`logoUrl`, `className`, `size`) porque otras pantallas la importan; el
 * sistema de marca completo vive en `@/components/brand`.
 */
export function BrandMark({
  logoUrl,
  className,
  size = 36,
}: {
  logoUrl?: string | null
  className?: string
  /** Lado en px. Por defecto 36. */
  size?: number
}) {
  if (logoUrl) {
    return (
      <span
        className={cn(
          'relative flex shrink-0 items-center justify-center overflow-hidden rounded-[28%] border bg-card shadow-xs',
          className,
        )}
        style={{ width: size, height: size }}
      >
        <img src={logoUrl} alt="" className="size-full object-contain" loading="lazy" />
      </span>
    )
  }
  return (
    <BrandIsotipo
      size={size}
      className={cn('rounded-[27%] shadow-md shadow-primary/20', className)}
    />
  )
}

export { BrandIsotipo, BrandLogo, BrandWordmark } from '@/components/brand'
