import { ShieldAlert } from 'lucide-react'
import { useSession } from '@/features/auth/session'

/**
 * Aviso del panel cuando la PLATAFORMA suspendió la inmobiliaria: el equipo puede seguir
 * entrando, pero sus inmuebles no salen en el portal ni en su catálogo. No muestra el motivo
 * interno (solo lo ve la plataforma).
 */
export function SuspendedBanner() {
  const session = useSession()
  if (!session?.tenant.suspended) return null
  return (
    <div
      role="status"
      className="border-warning/40 border-b bg-warning/15 px-4 py-2.5 text-sm sm:px-6"
      data-suspended-banner
    >
      <div className="mx-auto flex max-w-7xl items-start gap-2.5 lg:px-2">
        <ShieldAlert
          className="mt-0.5 size-4 shrink-0 text-warning-foreground dark:text-warning"
          aria-hidden="true"
        />
        <p className="min-w-0">
          <span className="font-semibold">Cuenta suspendida.</span> Tus inmuebles no se están
          mostrando en el portal ni en tu catálogo público. Escríbenos para reactivarla; mientras
          tanto puedes seguir usando el panel.
        </p>
      </div>
    </div>
  )
}
