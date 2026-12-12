import { BrandIsotipo } from '@/components/brand'
import { cn } from '@/lib/utils'

/**
 * Marca en las páginas públicas: el logo de la inmobiliaria si lo subió; si no, el isotipo de
 * Bizzgrowth ARM. Igual que `BrandMark` del panel, pero sin importar el shell del CRM.
 */
export function PublicBrandMark({
  logoUrl,
  className,
  size = 36,
}: {
  logoUrl?: string | null
  className?: string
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
