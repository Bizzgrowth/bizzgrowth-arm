import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { FileCheck2, LogOut } from 'lucide-react'
import { type FormEvent, useId, useState } from 'react'
import { BrandLogo } from '@/components/brand'
import { Button } from '@/components/ui/button'
import { ConsentField } from '@/features/public/consent-field'
import { isApiError } from '@/lib/api-client'
import { safeRedirect } from '@/lib/safe-redirect'
import { toast } from '@/lib/toast'
import { acceptLegalTerms } from '../legal-acceptance'
import { sessionQueryOptions, useSession } from '../session'
import { useLogout } from '../use-logout'
import { useShake } from '../use-shake'

/**
 * `/aceptar-terminos` la cuenta no tiene la aceptación VIGENTE de los términos y la
 * autorización de datos (`panel_account`): activada sin la casilla de la invitación o el texto
 * cambió de versión. La prueba la debe dar el PROPIO titular (Ley 1581 art. 9), así que hasta
 * aceptar no se usa el panel: aquí solo se puede aceptar o cerrar sesión. La casilla nunca viene
 * marcada y muestra el texto exacto con los enlaces a los Términos y a la Política de datos.
 */
export function LegalAcceptancePage({ redirectTo }: { redirectTo?: string }) {
  const consentId = useId()
  const [accepted, setAccepted] = useState(false)
  const [missing, setMissing] = useState(false)
  const [scope, shake] = useShake()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const session = useSession()
  const logout = useLogout()

  const accept = useMutation({
    meta: { silentError: true },
    mutationFn: acceptLegalTerms,
    onSuccess: async () => {
      // La sesión deja de pedir la aceptación: se refresca antes de entrar (las guardas la leen).
      await queryClient.fetchQuery({ ...sessionQueryOptions, staleTime: 0 }).catch(() => null)
      toast.success('Gracias. Ya puedes usar el panel.')
      await navigate({ href: safeRedirect(redirectTo) ?? '/dashboard', replace: true })
    },
    onError: (e) => {
      shake()
      if (isApiError(e) && e.status === 409) {
        toast.error('El texto de los términos se actualizó', {
          description: 'Recarga la página para leer la versión vigente antes de aceptarla.',
          action: { label: 'Recargar', onClick: () => window.location.reload() },
        })
        return
      }
      toast.error(isApiError(e) ? e.message : 'No se pudo guardar tu aceptación. Intenta de nuevo')
    },
  })

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!accepted) {
      setMissing(true)
      shake()
      return
    }
    accept.mutate()
  }

  const errorId = `${consentId}-error`
  return (
    <main className="mx-auto grid min-h-dvh w-full max-w-2xl content-start gap-6 px-5 py-8 sm:content-center sm:py-12">
      <BrandLogo size="sm" />
      <div className="grid gap-2">
        <div className="flex items-start gap-2.5">
          <FileCheck2 className="mt-1 size-6 shrink-0 text-primary" aria-hidden="true" />
          <h1 className="text-balance font-display font-semibold text-2xl">
            Antes de continuar, acepta los términos de tu cuenta
          </h1>
        </div>
        <p className="text-pretty text-muted-foreground">
          Para usar el panel necesitamos que tú, como titular de la cuenta, aceptes los términos y
          condiciones de uso y autorices el tratamiento de tus datos de usuario. Si el texto cambia,
          te lo volveremos a pedir.
        </p>
      </div>
      <form
        ref={scope}
        onSubmit={onSubmit}
        noValidate
        aria-labelledby={`${consentId}-titulo`}
        className="grid gap-5 rounded-2xl border bg-card p-4 shadow-sm sm:p-6"
      >
        <h2 id={`${consentId}-titulo`} className="sr-only">
          Aceptación de términos y autorización de datos
        </h2>
        {session && (
          <p className="text-muted-foreground text-sm">
            Cuenta: <span className="font-medium text-foreground">{session.user.email}</span>
            {' · '}
            {session.tenant.name}
          </p>
        )}
        <div className="grid gap-1.5">
          <ConsentField
            id={consentId}
            purpose="panel_account"
            checked={accepted}
            onCheckedChange={(v) => {
              setAccepted(v)
              if (v) setMissing(false)
            }}
            invalid={missing}
            errorId={errorId}
            className="sm:p-4"
          />
          {missing && (
            <p id={errorId} role="alert" className="text-destructive text-sm">
              Para continuar debes aceptar los términos y la autorización de datos.
            </p>
          )}
        </div>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            onClick={() => logout.mutate()}
            loading={logout.isPending}
            disabled={accept.isPending}
          >
            {!logout.isPending && <LogOut />}
            Cerrar sesión
          </Button>
          <Button type="submit" size="lg" loading={accept.isPending} disabled={accept.isPending}>
            {accept.isPending ? 'Guardando…' : 'Aceptar y continuar'}
          </Button>
        </div>
      </form>
    </main>
  )
}
