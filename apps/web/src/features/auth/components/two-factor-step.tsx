import { KeyRound, ShieldCheck } from 'lucide-react'
import { type FormEvent, useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { type AuthErrorLike, authErrorMessage, authPost } from '../auth-client'
import { useShake } from '../use-shake'
import { FormAlert } from './form-alert'

/**
 * Segundo paso del inicio de sesión: código de la app de autenticación (TOTP, 6 dígitos) o
 * un código de recuperación de un solo uso. "Confiar en este dispositivo" evita pedirlo 30 días.
 */
export function TwoFactorStep({
  onVerified,
  onRestart,
}: {
  onVerified: () => Promise<void>
  onRestart: () => void
}) {
  const [scope, shake] = useShake()
  const [useBackup, setUseBackup] = useState(false)
  const [code, setCode] = useState('')
  const [trustDevice, setTrustDevice] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<AuthErrorLike | null>(null)
  const trustId = useId()

  const valid = useBackup ? code.trim().length >= 8 : /^\d{6}$/.test(code)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!valid || pending) {
      shake()
      return
    }
    setPending(true)
    setError(null)
    const res = await authPost(
      useBackup ? '/two-factor/verify-backup-code' : '/two-factor/verify-totp',
      { code: code.trim(), trustDevice },
    )
    setPending(false)
    if (res.error) {
      shake()
      setCode('')
      if (
        res.error.code === 'INVALID_TWO_FACTOR_COOKIE' ||
        res.error.code === 'TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE'
      ) {
        onRestart()
        return
      }
      setError(res.error)
      return
    }
    await onVerified()
  }

  return (
    <form ref={scope} onSubmit={submit} noValidate className="grid gap-5">
      <div className="flex items-start gap-3 rounded-xl bg-muted/60 p-3.5">
        <ShieldCheck className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
        <p className="text-muted-foreground text-sm">
          {useBackup
            ? 'Escribe uno de tus códigos de recuperación. Cada código sirve una sola vez.'
            : 'Abre tu app de autenticación (Google Authenticator, Microsoft Authenticator, 1Password…) y escribe el código de 6 dígitos.'}
        </p>
      </div>
      {error ? <FormAlert title={authErrorMessage(error)} /> : null}
      <FormField label={useBackup ? 'Código de recuperación' : 'Código de verificación'}>
        <Input
          autoFocus
          autoComplete="one-time-code"
          inputMode={useBackup ? 'text' : 'numeric'}
          pattern={useBackup ? undefined : '[0-9]*'}
          maxLength={useBackup ? 32 : 6}
          placeholder={useBackup ? 'abcde-12345' : '123456'}
          leading={<KeyRound />}
          className="h-11 font-mono tracking-widest"
          value={code}
          onChange={(e) =>
            setCode(useBackup ? e.target.value : e.target.value.replace(/\D/g, '').slice(0, 6))
          }
        />
      </FormField>
      <div className="flex items-center gap-2.5">
        <Checkbox
          id={trustId}
          checked={trustDevice}
          onCheckedChange={(v) => setTrustDevice(v === true)}
        />
        <Label htmlFor={trustId} className="font-normal text-muted-foreground">
          Confiar en este dispositivo durante 30 días
        </Label>
      </div>
      <Button
        type="submit"
        size="lg"
        loading={pending}
        disabled={pending || !valid}
        className="w-full"
      >
        {pending ? 'Verificando…' : 'Verificar y entrar'}
      </Button>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <button
          type="button"
          className="font-medium text-primary underline-offset-4 hover:underline"
          onClick={() => {
            setUseBackup((v) => !v)
            setCode('')
            setError(null)
          }}
        >
          {useBackup ? 'Usar el código de la app' : 'Usar un código de recuperación'}
        </button>
        <button
          type="button"
          className="text-muted-foreground underline-offset-4 hover:underline"
          onClick={onRestart}
        >
          Volver
        </button>
      </div>
    </form>
  )
}
