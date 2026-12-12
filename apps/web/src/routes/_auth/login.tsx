import { createFileRoute } from '@tanstack/react-router'
import { AuthCard } from '@/features/auth/components/auth-card'
import { LoginForm } from '@/features/auth/components/login-form'

/**
 * Acceso del equipo de las inmobiliarias. No hay registro público ni enlace desde el portal:
 * el staff entra escribiendo la URL (`/login`); `noindex` lo pone el layout `_auth`.
 */
export const Route = createFileRoute('/_auth/login')({
  head: () => ({ meta: [{ title: 'Iniciar sesión · Bizzgrowth ARM' }] }),
  component: LoginPage,
})

function LoginPage() {
  const { redirect } = Route.useSearch()
  return (
    <AuthCard title="Bienvenido de nuevo" description="Ingresa para gestionar tu inmobiliaria.">
      <LoginForm redirectTo={redirect} />
    </AuthCard>
  )
}
