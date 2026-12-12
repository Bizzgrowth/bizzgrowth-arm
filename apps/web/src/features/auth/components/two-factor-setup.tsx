import { useQueryClient } from '@tanstack/react-query'
import { Copy, Download, KeyRound, ShieldCheck, ShieldOff } from 'lucide-react'
import { type FormEvent, useMemo, useState } from 'react'
import { renderSVG } from 'uqr'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { PasswordInput } from '@/components/ui/password-input'
import { queryKeys } from '@/lib/query-keys'
import { toast } from '@/lib/toast'
import { authErrorMessage, authPost } from '../auth-client'
import { FormAlert } from './form-alert'

/**
 * Verificación en dos pasos (TOTP, ASVS V6.5/6.6): activar con QR (o clave manual), confirmar
 * con el primer código, mostrar UNA vez los códigos de recuperación (copiar/descargar),
 * regenerarlos y desactivar. Toda acción sensible pide la contraseña actual.
 */
type Step =
  | { kind: 'idle' }
  | { kind: 'password'; action: 'enable' | 'disable' | 'codes' }
  | { kind: 'scan'; totpURI: string; backupCodes: string[] }
  | { kind: 'codes'; backupCodes: string[] }

export function TwoFactorSetup({
  enabled,
  required,
  onChanged,
}: {
  enabled: boolean
  required: boolean
  onChanged?: () => void
}) {
  const qc = useQueryClient()
  const [step, setStep] = useState<Step>({ kind: 'idle' })

  const refresh = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: queryKeys.accountSecurity.all }),
      qc.invalidateQueries({ queryKey: queryKeys.session }),
    ])
    onChanged?.()
  }

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          {enabled ? (
            <ShieldCheck className="size-5 text-success" aria-hidden="true" />
          ) : (
            <ShieldOff className="size-5 text-muted-foreground" aria-hidden="true" />
          )}
          <span className="font-medium text-sm">{enabled ? 'Activa' : 'Desactivada'}</span>
          {required ? <Badge variant="warning">Obligatoria para tu rol</Badge> : null}
        </div>
        <div className="flex flex-wrap gap-2">
          {enabled ? (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setStep({ kind: 'password', action: 'codes' })}
              >
                <KeyRound />
                Nuevos códigos de recuperación
              </Button>
              {required ? null : (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setStep({ kind: 'password', action: 'disable' })}
                >
                  Desactivar
                </Button>
              )}
            </>
          ) : (
            <Button size="sm" onClick={() => setStep({ kind: 'password', action: 'enable' })}>
              <ShieldCheck />
              Activar
            </Button>
          )}
        </div>
      </div>
      <p className="text-muted-foreground text-sm">
        Además de la contraseña, al iniciar sesión te pediremos un código de 6 dígitos de una app de
        autenticación. Aunque alguien obtenga tu contraseña, no podrá entrar.
      </p>

      {step.kind === 'scan' ? (
        <ScanStep
          totpURI={step.totpURI}
          onVerified={async () => {
            await refresh()
            toast.success('Verificación en dos pasos activada')
            setStep({ kind: 'codes', backupCodes: step.backupCodes })
          }}
          onCancel={() => setStep({ kind: 'idle' })}
        />
      ) : null}
      {step.kind === 'codes' ? (
        <BackupCodes codes={step.backupCodes} onDone={() => setStep({ kind: 'idle' })} />
      ) : null}

      <PasswordDialog
        open={step.kind === 'password'}
        action={step.kind === 'password' ? step.action : 'enable'}
        onClose={() => setStep({ kind: 'idle' })}
        onConfirmed={async (action, data) => {
          if (action === 'enable' && data?.totpURI) {
            setStep({ kind: 'scan', totpURI: data.totpURI, backupCodes: data.backupCodes ?? [] })
          } else if (action === 'codes' && data?.backupCodes) {
            setStep({ kind: 'codes', backupCodes: data.backupCodes })
          } else {
            await refresh()
            toast.success('Verificación en dos pasos desactivada')
            setStep({ kind: 'idle' })
          }
        }}
      />
    </div>
  )
}

interface TwoFactorResponse {
  totpURI?: string
  backupCodes?: string[]
}

const ACTION_COPY = {
  enable: {
    title: 'Activar la verificación en dos pasos',
    endpoint: '/two-factor/enable',
    cta: 'Continuar',
  },
  disable: {
    title: 'Desactivar la verificación en dos pasos',
    endpoint: '/two-factor/disable',
    cta: 'Desactivar',
  },
  codes: {
    title: 'Generar nuevos códigos de recuperación',
    endpoint: '/two-factor/generate-backup-codes',
    cta: 'Generar',
  },
} as const

function PasswordDialog({
  open,
  action,
  onClose,
  onConfirmed,
}: {
  open: boolean
  action: 'enable' | 'disable' | 'codes'
  onClose: () => void
  onConfirmed: (
    action: 'enable' | 'disable' | 'codes',
    data: TwoFactorResponse | null,
  ) => Promise<void>
}) {
  const [password, setPassword] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const copy = ACTION_COPY[action]

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!password || pending) return
    setPending(true)
    setError(null)
    const res = await authPost<TwoFactorResponse>(copy.endpoint, { password })
    setPending(false)
    if (res.error) {
      setError(authErrorMessage(res.error))
      return
    }
    setPassword('')
    await onConfirmed(action, res.data)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          setPassword('')
          setError(null)
          onClose()
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{copy.title}</DialogTitle>
            <DialogDescription>
              Por seguridad, confirma tu contraseña actual.
              {action === 'codes' ? ' Los códigos anteriores dejarán de servir.' : ''}
            </DialogDescription>
          </DialogHeader>
          {error ? <FormAlert title={error} /> : null}
          <FormField label="Contraseña actual">
            <PasswordInput
              autoComplete="current-password"
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </FormField>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancelar
            </Button>
            <Button
              type="submit"
              variant={action === 'disable' ? 'destructive' : 'default'}
              loading={pending}
              disabled={!password || pending}
            >
              {copy.cta}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function ScanStep({
  totpURI,
  onVerified,
  onCancel,
}: {
  totpURI: string
  onVerified: () => Promise<void>
  onCancel: () => void
}) {
  const [code, setCode] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const qr = useMemo(
    () =>
      `data:image/svg+xml;charset=utf-8,${encodeURIComponent(renderSVG(totpURI, { pixelSize: 6, border: 2 }))}`,
    [totpURI],
  )
  const secret = new URL(totpURI).searchParams.get('secret') ?? ''

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!/^\d{6}$/.test(code) || pending) return
    setPending(true)
    setError(null)
    const res = await authPost('/two-factor/verify-totp', { code })
    setPending(false)
    if (res.error) {
      setCode('')
      setError(authErrorMessage(res.error))
      return
    }
    await onVerified()
  }

  return (
    <form onSubmit={submit} className="grid gap-4 rounded-2xl border bg-muted/30 p-4 sm:p-5">
      <ol className="grid list-decimal gap-1 pl-5 text-sm">
        <li>
          Instala una app de autenticación (Google Authenticator, Microsoft Authenticator,
          1Password…).
        </li>
        <li>Escanea el código QR o escribe la clave manualmente.</li>
        <li>Escribe el código de 6 dígitos que muestra la app.</li>
      </ol>
      <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
        <img
          src={qr}
          alt="Código QR para la app de autenticación"
          width={176}
          height={176}
          className="size-44 rounded-xl bg-white p-1.5 shadow-sm"
        />
        <div className="grid w-full min-w-0 gap-3">
          <div className="grid gap-1">
            <span className="text-muted-foreground text-xs">Clave manual</span>
            <code className="break-all rounded-lg bg-background px-2.5 py-2 font-mono text-xs tracking-wider">
              {secret.replace(/(.{4})/g, '$1 ').trim()}
            </code>
          </div>
          {error ? <FormAlert title={error} /> : null}
          <FormField label="Código de 6 dígitos">
            <Input
              autoComplete="one-time-code"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={6}
              placeholder="123456"
              className="h-11 font-mono tracking-widest"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            />
          </FormField>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onCancel}>
              Cancelar
            </Button>
            <Button type="submit" loading={pending} disabled={pending || code.length !== 6}>
              Verificar y activar
            </Button>
          </div>
        </div>
      </div>
    </form>
  )
}

function BackupCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const text = codes.join('\n')
  return (
    <div className="grid gap-4 rounded-2xl border border-warning/40 bg-warning/8 p-4 sm:p-5">
      <div className="grid gap-1">
        <p className="font-medium text-sm">Guarda tus códigos de recuperación</p>
        <p className="text-muted-foreground text-sm">
          Sirven para entrar si pierdes el teléfono. Cada uno funciona una sola vez y no los
          volveremos a mostrar.
        </p>
      </div>
      <ul
        className="grid grid-cols-2 gap-2 font-mono text-sm sm:grid-cols-5"
        aria-label="Códigos de recuperación"
      >
        {codes.map((c) => (
          <li key={c} className="rounded-lg bg-background px-2 py-1.5 text-center">
            {c}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            navigator.clipboard
              .writeText(text)
              .then(() => toast.success('Códigos copiados'))
              .catch(() => toast.error('No se pudieron copiar'))
          }
        >
          <Copy />
          Copiar
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            const url = URL.createObjectURL(new Blob([`${text}\n`], { type: 'text/plain' }))
            const a = document.createElement('a')
            a.href = url
            a.download = 'codigos-recuperacion-arm.txt'
            a.click()
            URL.revokeObjectURL(url)
          }}
        >
          <Download />
          Descargar
        </Button>
        <Button type="button" size="sm" onClick={onDone}>
          Ya los guardé
        </Button>
      </div>
    </div>
  )
}
