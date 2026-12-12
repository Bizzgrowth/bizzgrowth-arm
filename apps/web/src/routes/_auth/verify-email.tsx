import { createFileRoute, Link } from '@tanstack/react-router'
import { MailCheck, MailWarning } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { AuthCard } from '@/features/auth/components/auth-card'
import { ResendVerificationForm } from '@/features/auth/components/resend-verification-form'

// La API (Better Auth) redirige aquí tras abrir el enlace del correo. Si confirmó e inició
// sesión, el layout `_auth` ya redirige al panel; aquí solo llegan los casos sin sesión:
// enlace inválido/vencido (?error=…) o ya usado.
const searchSchema = (search: Record<string, unknown>): { error?: string } => ({
  error: typeof search.error === 'string' ? search.error : undefined,
})

export const Route = createFileRoute('/_auth/verify-email')({
  validateSearch: searchSchema,
  head: () => ({ meta: [{ title: 'Confirmar correo · Bizzgrowth ARM' }] }),
  component: VerifyEmailPage,
})

function VerifyEmailPage() {
  const { error } = Route.useSearch()
  if (!error) {
    return (
      <EmptyState
        icon={MailCheck}
        title="Tu correo ya está confirmado"
        description="Inicia sesión con tu correo y tu contraseña para continuar."
        actions={
          <Button asChild>
            <Link to="/login">Iniciar sesión</Link>
          </Button>
        }
      />
    )
  }
  return (
    <AuthCard
      title="El enlace no es válido o venció"
      description="Por seguridad los enlaces de confirmación duran 24 horas. Pide uno nuevo."
    >
      <div className="grid gap-4">
        <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-warning/15 text-warning-foreground dark:text-warning">
          <MailWarning className="size-6" />
        </div>
        <ResendVerificationForm />
      </div>
    </AuthCard>
  )
}
