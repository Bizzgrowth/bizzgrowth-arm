import { createFileRoute, Link } from '@tanstack/react-router'
import { LinkIcon } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { AuthCard } from '@/features/auth/components/auth-card'
import { ResetPasswordForm } from '@/features/auth/components/reset-password-form'

// Better Auth redirige aquí con ?token=… (o ?error=INVALID_TOKEN si el enlace no sirve).
// `invite=1`: activación de una cuenta invitada (exige aceptar términos y datos).
const searchSchema = (
  search: Record<string, unknown>,
): { token?: string; error?: string; invite?: boolean } => ({
  token: typeof search.token === 'string' ? search.token : undefined,
  error: typeof search.error === 'string' ? search.error : undefined,
  invite: search.invite === 1 || search.invite === '1' || search.invite === true || undefined,
})

export const Route = createFileRoute('/_auth/reset-password')({
  validateSearch: searchSchema,
  head: () => ({ meta: [{ title: 'Nueva contraseña · Bizzgrowth ARM' }] }),
  component: ResetPasswordPage,
})

function ResetPasswordPage() {
  const { token, error, invite } = Route.useSearch()
  const [invalid, setInvalid] = useState(!token || Boolean(error))

  if (invalid || !token) {
    return (
      <EmptyState
        icon={LinkIcon}
        title="El enlace no es válido o expiró"
        description="Por seguridad, los enlaces de recuperación duran poco y sirven una sola vez. Solicita uno nuevo."
        actions={
          <>
            <Button asChild>
              <Link to="/forgot-password">Solicitar nuevo enlace</Link>
            </Button>
            <Button variant="ghost" asChild>
              <Link to="/login">Volver al inicio de sesión</Link>
            </Button>
          </>
        }
      />
    )
  }

  return (
    <AuthCard
      title={invite ? 'Activa tu cuenta' : 'Crea una nueva contraseña'}
      description="Elige una contraseña segura que no uses en otros sitios."
    >
      <ResetPasswordForm
        token={token}
        invite={invite === true}
        onInvalidToken={() => setInvalid(true)}
      />
    </AuthCard>
  )
}
