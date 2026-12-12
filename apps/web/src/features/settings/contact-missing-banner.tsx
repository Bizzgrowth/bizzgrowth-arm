import { Link } from '@tanstack/react-router'
import { PhoneOff } from 'lucide-react'
import { useSession } from '@/features/auth/session'
import { usePermissions } from '@/features/auth/use-permissions'

/**
 * Aviso del panel: la inmobiliaria no tiene un número de contacto público válido (WhatsApp
 * o teléfono), por lo que NO sale en el portal. Solo lo ve quien puede completarlo
 * (`settings:manage`); desaparece al guardar el número (la sesión se vuelve a leer).
 */
export function ContactMissingBanner() {
  const session = useSession()
  const { can } = usePermissions()
  if (!session?.tenant.contactMissing || !can('settings:manage')) return null
  return (
    <div
      role="status"
      className="border-warning/40 border-b bg-warning/15 px-4 py-2.5 text-sm sm:px-6"
      data-contact-missing-banner
    >
      <div className="mx-auto flex max-w-7xl items-start gap-2.5 lg:px-2">
        <PhoneOff
          className="mt-0.5 size-4 shrink-0 text-warning-foreground dark:text-warning"
          aria-hidden="true"
        />
        <p className="min-w-0">
          <span className="font-semibold">Tu inmobiliaria no se muestra en el portal.</span> Falta
          un número de contacto: agrega tu WhatsApp (o un teléfono si no tienes) para que los
          interesados te escriban o te llamen.{' '}
          <Link
            to="/settings"
            search={{ tab: 'general' }}
            className="whitespace-nowrap font-medium underline underline-offset-2"
          >
            Completar ahora
          </Link>
        </p>
      </div>
    </div>
  )
}
