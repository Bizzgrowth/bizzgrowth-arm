import {
  type MetaDiscovery,
  metaDiscoverySchema,
  metaNumberConnectSchema,
  type NumberConnectResult,
  numberConnectResultSchema,
  type WhatsappNumber,
  type WhatsappOverview,
} from '@inmobiliaria/contracts'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ArrowLeft, Check, LogIn, Search } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { formatPhone } from '@/components/shared/formatters'
import { ResponsiveDialog } from '@/components/shared/responsive-dialog'
import { Button } from '@/components/ui/button'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { PasswordInput } from '@/components/ui/password-input'
import { InlineNotice } from '@/features/settings/components/settings-section'
import { api } from '@/lib/api-client'
import { conflictReason, hasFreeSlot, isPlanLimit, whatsappKeys } from './api'
import { PLAN_LIMIT_TITLE, planLimitText } from './copy'
import { runEmbeddedSignup } from './embedded-signup'
import { isSelectable, MetaNumberPicker, type PickState } from './meta-number-picker'

/*
 * CONECTAR por la API oficial de Meta, "pega el token" (CANALES-Y-BANDEJA.md §4.2):
 *  1. token permanente del usuario del sistema → `meta/discover` (no se guarda) → números con su
 *     `availability`; sin descubrimiento en el servidor, se escriben WABA y phone_number_id.
 *  2. elegir número (PIN si Meta lo pide; "¿qué vía usar?" si se une a una bandeja con QR).
 *  3. `meta/connect`: verifica, registra, suscribe el webhook propio. Nada más que pegar.
 * "Conectar con Facebook" (Embedded Signup) solo si el servidor lo informa disponible.
 */

type Step = 'token' | 'pick' | 'done'
const EMPTY_PICK: PickState = { phoneNumberId: null, pin: '', name: '', makeActive: false }

function failure(e: unknown, limit: number) {
  if (isPlanLimit(e)) return { title: PLAN_LIMIT_TITLE, text: planLimitText(limit) }
  if (conflictReason(e) === 'number_unavailable') {
    return { title: 'Número no disponible', text: e instanceof Error ? e.message : '' }
  }
  return {
    title: 'No se pudo conectar con Meta',
    text: e instanceof Error ? e.message : 'Revisa el token e intenta de nuevo.',
  }
}

export function MetaConnectDialog({
  open,
  overview,
  numbers,
  onClose,
}: {
  open: boolean
  overview: WhatsappOverview
  numbers: WhatsappNumber[]
  onClose: () => void
}) {
  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Conectar con la API oficial de Meta"
      description="WhatsApp Business Cloud API: pega el token y elige el número. El webhook se configura solo."
      className="sm:max-w-2xl"
      dirty="auto"
    >
      {open && <MetaBody overview={overview} numbers={numbers} onClose={onClose} />}
    </ResponsiveDialog>
  )
}

function MetaBody({
  overview,
  numbers,
  onClose,
}: {
  overview: WhatsappOverview
  numbers: WhatsappNumber[]
  onClose: () => void
}) {
  const qc = useQueryClient()
  const [step, setStep] = useState<Step>('token')
  const [token, setToken] = useState('')
  const [manual, setManual] = useState({ wabaId: '', phoneNumberId: '', appSecret: '', pin: '' })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [found, setFound] = useState<MetaDiscovery | null>(null)
  const [pick, setPick] = useState<PickState>(EMPTY_PICK)
  const [done, setDone] = useState<NumberConnectResult | null>(null)
  const discovery = overview.meta.discovery
  const names = Object.fromEntries(numbers.map((n) => [n.id, n.name]))

  const finish = (r: NumberConnectResult) => {
    setDone(r)
    setStep('done')
    setToken('')
  }
  const refresh = () => void qc.invalidateQueries({ queryKey: whatsappKeys.all })

  const discover = useMutation({
    mutationFn: (accessToken: string) =>
      api.post('/v1/whatsapp/meta/discover', { accessToken }, { schema: metaDiscoverySchema }),
    meta: { silentError: true },
    onSuccess: (r) => {
      setFound(r)
      const first = r.numbers.find((n) => isSelectable(n, hasFreeSlot(overview)))
      setPick({ ...EMPTY_PICK, phoneNumberId: first?.phoneNumberId ?? null })
      setStep('pick')
    },
  })

  const connect = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api.post('/v1/whatsapp/meta/connect', body, { schema: numberConnectResultSchema }),
    meta: { silentError: true },
    onSuccess: finish,
    onSettled: refresh,
  })

  const embedded = useMutation({
    mutationFn: async () => {
      const es = overview.meta.embeddedSignup
      if (!es) throw new Error('Conectar con Facebook no está disponible')
      const r = await runEmbeddedSignup(es.appId, es.configId)
      return api.post('/v1/whatsapp/meta/embedded-signup', r, { schema: numberConnectResultSchema })
    },
    meta: { silentError: true },
    onSuccess: finish,
    onSettled: refresh,
  })

  /** Valida con el esquema del contrato y deja los errores por campo. */
  const validate = (body: Record<string, unknown>) => {
    const r = metaNumberConnectSchema.safeParse(body)
    if (r.success) return true
    const next: Record<string, string> = {}
    for (const i of r.error.issues) {
      const k = String(i.path[0] ?? 'form')
      next[k] ??= i.message
    }
    setErrors(next)
    return false
  }

  const submitToken = (e: FormEvent) => {
    e.preventDefault()
    setErrors({})
    const opt = (v: string) => (v.trim() ? v.trim() : undefined)
    if (discovery) {
      if (token.trim().length < 20) {
        setErrors({ accessToken: 'Pega el token de acceso completo' })
        return
      }
      discover.mutate(token.trim())
      return
    }
    const body = {
      accessToken: token.trim(),
      wabaId: manual.wabaId.trim(),
      phoneNumberId: manual.phoneNumberId.trim(),
      appSecret: opt(manual.appSecret),
      pin: opt(manual.pin),
    }
    if (validate(body)) connect.mutate(body)
  }

  const picked = found?.numbers.find((n) => n.phoneNumberId === pick.phoneNumberId)
  const selected = picked && isSelectable(picked, hasFreeSlot(overview)) ? picked : null
  const submitPick = () => {
    if (!selected) return
    setErrors({})
    const body = {
      accessToken: token.trim(),
      wabaId: selected.wabaId,
      phoneNumberId: selected.phoneNumberId,
      appSecret: manual.appSecret.trim() || undefined,
      pin: selected.needsRegistration ? pick.pin : undefined,
      name: pick.name.trim() || undefined,
      makeActive: pick.makeActive,
    }
    if (validate(body)) connect.mutate(body)
  }

  const error = connect.error ?? discover.error ?? embedded.error
  const busy = connect.isPending || discover.isPending || embedded.isPending
  const fail = error ? failure(error, overview.numbersLimit) : null

  if (step === 'done' && done) return <Done result={done} onClose={onClose} />

  return (
    <div className="grid gap-5">
      {fail && (
        <InlineNotice tone="destructive" icon={<AlertTriangle />} title={fail.title}>
          {fail.text}
        </InlineNotice>
      )}

      {step === 'token' && (
        <form className="grid gap-4" onSubmit={submitToken} noValidate id="meta-token-form">
          {overview.meta.embeddedSignup && (
            <>
              <Button
                type="button"
                variant="outline"
                className="justify-center"
                loading={embedded.isPending}
                onClick={() => embedded.mutate()}
              >
                <LogIn />
                Conectar con Facebook
              </Button>
              <p className="text-center text-muted-foreground text-xs">o pega el token a mano</p>
            </>
          )}
          <FormField
            label="Token de acceso permanente"
            description="De un usuario del sistema de tu Business Manager (Configuración del negocio › Usuarios del sistema › Generar token). Solo se usa para conectar."
            error={errors.accessToken}
          >
            <PasswordInput
              value={token}
              autoComplete="off"
              onChange={(e) => setToken(e.target.value)}
            />
          </FormField>
          {!discovery && (
            <>
              <InlineNotice tone="info" title="Escribe la cuenta y el número">
                El servidor no busca los números por ti: cópialos de Meta for Developers › WhatsApp
                › Configuración de la API.
              </InlineNotice>
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField label="ID de la cuenta de WhatsApp Business" error={errors.wabaId}>
                  <Input
                    inputMode="numeric"
                    value={manual.wabaId}
                    onChange={(e) => setManual((m) => ({ ...m, wabaId: e.target.value }))}
                  />
                </FormField>
                <FormField label="Phone number ID" error={errors.phoneNumberId}>
                  <Input
                    inputMode="numeric"
                    value={manual.phoneNumberId}
                    onChange={(e) => setManual((m) => ({ ...m, phoneNumberId: e.target.value }))}
                  />
                </FormField>
                <FormField
                  label="PIN de dos pasos"
                  description="Solo si Meta lo pide."
                  error={errors.pin}
                >
                  <Input
                    inputMode="numeric"
                    maxLength={6}
                    value={manual.pin}
                    onChange={(e) =>
                      setManual((m) => ({ ...m, pin: e.target.value.replace(/\D/g, '') }))
                    }
                  />
                </FormField>
              </div>
            </>
          )}
          <details className="group rounded-xl border px-3.5 py-2.5 text-sm">
            <summary className="cursor-pointer select-none font-medium text-muted-foreground">
              Uso una app de Meta propia
            </summary>
            <div className="pt-3">
              <FormField
                label="Secreto de la app"
                description="Solo si tu token es de una app tuya y no de la de la plataforma."
                error={errors.appSecret}
              >
                <PasswordInput
                  value={manual.appSecret}
                  autoComplete="off"
                  onChange={(e) => setManual((m) => ({ ...m, appSecret: e.target.value }))}
                />
              </FormField>
            </div>
          </details>
        </form>
      )}

      {step === 'pick' && found && (
        <MetaNumberPicker
          numbers={found.numbers}
          numberNames={names}
          freeSlot={hasFreeSlot(overview)}
          numbersLimit={overview.numbersLimit}
          value={pick}
          onChange={setPick}
          pinError={errors.pin}
        />
      )}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
        {step === 'pick' ? (
          <Button variant="ghost" onClick={() => setStep('token')} disabled={busy}>
            <ArrowLeft />
            Atrás
          </Button>
        ) : (
          <span className="hidden sm:block" />
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancelar
          </Button>
          {step === 'token' ? (
            <Button type="submit" form="meta-token-form" loading={busy}>
              {discovery ? <Search /> : <Check />}
              {discovery ? 'Buscar mis números' : 'Conectar'}
            </Button>
          ) : (
            <Button onClick={submitPick} loading={busy} disabled={!selected}>
              <Check />
              Conectar este número
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}

function Done({ result, onClose }: { result: NumberConnectResult; onClose: () => void }) {
  const n = result.number
  return (
    <div className="grid gap-5">
      <InlineNotice tone="success" icon={<Check />} title="Conectado por la API de Meta">
        {n.phoneE164 ? `${formatPhone(n.phoneE164)} · ` : ''}Bandeja «{n.name}». Los mensajes de tus
        clientes ya entran por la API oficial; no tienes que configurar nada en Meta.
      </InlineNotice>
      {n.routeChoiceNeeded && (
        <InlineNotice tone="warning" icon={<AlertTriangle />} title="¿Qué vía usar para enviar?">
          Este número también está conectado por código QR. Elige en su tarjeta por cuál salen los
          mensajes; mientras tanto sigue la que ya estaba activa.
        </InlineNotice>
      )}
      <div className="flex justify-end">
        <Button onClick={onClose}>Listo</Button>
      </div>
    </div>
  )
}
