import type { PlatformTenantDetail } from '@inmobiliaria/contracts'
import { Link } from '@tanstack/react-router'
import { ShieldCheck } from 'lucide-react'
import { buttonVariants } from '@/components/ui/button'
import { SheetSection } from './parts'

/**
 * Moderación de una inmobiliaria. Ya no hay "revisión previa": publica al instante y el
 * filtro automático solo deja alertas. Aquí, el acceso directo a sus alertas en la consola.
 */
export function ModerationSection({ tenant: t }: { tenant: PlatformTenantDetail }) {
  return (
    <SheetSection title="Moderación del contenido">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-muted/30 px-3.5 py-2.5">
        <span className="grid min-w-0 gap-0.5 text-sm">
          <span className="font-medium">Publica al instante</span>
          <span className="text-muted-foreground text-xs">
            El filtro automático solo avisa. Tú revisas sus alertas y, si hace falta, ocultas una
            propiedad o una foto.
          </span>
        </span>
        <Link
          to="/plataforma/moderacion"
          search={{ tenant: t.id }}
          className={buttonVariants({ variant: 'outline', size: 'sm' })}
        >
          <ShieldCheck />
          Ver sus alertas
        </Link>
      </div>
    </SheetSection>
  )
}
