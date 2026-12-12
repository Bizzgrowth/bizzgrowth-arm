import {
  type NumberConnectResult,
  normalizePhone,
  numberConnectResultSchema,
  type WhatsappNumber,
} from '@inmobiliaria/contracts'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, QrCode } from 'lucide-react'
import { type FormEvent, useEffect, useId, useRef, useState } from 'react'
import { PhoneField } from '@/components/shared/phone-field'
import { ResponsiveDialog } from '@/components/shared/responsive-dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { InlineNotice } from '@/features/settings/components/settings-section'
import { ApiError, api } from '@/lib/api-client'
import { conflictReason, isPlanLimit, QR_POLL_MS, whatsappKeys } from './api'
import { NOT_CONFIGURED_QR, PLAN_LIMIT_TITLE, planLimitText } from './copy'
import { QrLinking } from './qr-linking'

/*
 * CONECTAR por QR (Evolution): bandeja NUEVA (`POST /v1/whatsapp/numbers`, reutiliza la
 * provisional vacía) o RECONECTAR una existente (`POST …/:id/connect`, misma instancia y QR
 * nuevo). Luego `QrLinking` sondea el estado de la vía y escucha el SSE (vía la invalidación de
 * la sección) hasta que el celular escanea.
 */

export type QrTarget = { mode: 'new' } | { mode: 'existing'; number: WhatsappNumber } | null

export function QrConnectDialog({
  target,
  numbersLimit,
  onClose,
  pollMs = QR_POLL_MS,
}: {
  target: QrTarget
  numbersLimit: number
  onClose: () => void
  pollMs?: number
}) {
  const title =
    target?.mode === 'existing'
      ? `Conectar "${target.number.name}" por QR`
      : 'Conectar por código QR'
  return (
    <ResponsiveDialog
      open={target !== null}
      onOpenChange={(o) => !o && onClose()}
      title={title}
      description="Vincula el WhatsApp del celular del negocio como un dispositivo más. Las conversaciones quedan en esta bandeja."
      className="sm:max-w-2xl"
    >
      {target && (
        <QrBody
          key={target.mode === 'existing' ? target.number.id : 'new'}
          target={target}
          numbersLimit={numbersLimit}
          pollMs={pollMs}
          onClose={onClose}
        />
      )}
    </ResponsiveDialog>
  )
}

interface ConnectInput {
  name?: string
  pairingPhone?: string
}

function errorText(e: unknown, limit: number) {
  if (isPlanLimit(e)) return { title: PLAN_LIMIT_TITLE, text: planLimitText(limit) }
  if (e instanceof ApiError && (e.status === 503 || e.code === 'NOT_CONFIGURED')) {
    return { title: 'Código QR no disponible', text: NOT_CONFIGURED_QR }
  }
  if (conflictReason(e) === 'number_unavailable') {
    return { title: 'Número no disponible', text: e instanceof Error ? e.message : '' }
  }
  return {
    title: 'No se pudo generar el código',
    text: e instanceof Error ? e.message : 'Intenta de nuevo en unos segundos.',
  }
}

function QrBody({
  target,
  numbersLimit,
  pollMs,
  onClose,
}: {
  target: Exclude<QrTarget, null>
  numbersLimit: number
  pollMs: number
  onClose: () => void
}) {
  const qc = useQueryClient()
  const [result, setResult] = useState<NumberConnectResult | null>(null)

  const connect = useMutation({
    mutationFn: (input: ConnectInput & { numberId?: string }) => {
      const { numberId, ...body } = input
      return numberId
        ? api.post(`/v1/whatsapp/numbers/${numberId}/connect`, body, {
            schema: numberConnectResultSchema,
          })
        : api.post('/v1/whatsapp/numbers', body, { schema: numberConnectResultSchema })
    },
    meta: { silentError: true },
    onSuccess: (r) => {
      setResult(r)
      qc.setQueryData(whatsappKeys.routeStatus(r.number.id, r.route.id), r.route)
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: whatsappKeys.all }),
  })

  // Reconectar: genera el QR al abrir (una sola vez, también en StrictMode).
  const started = useRef(false)
  const { mutate } = connect
  useEffect(() => {
    if (target.mode !== 'existing' || started.current) return
    started.current = true
    mutate({ numberId: target.number.id })
  }, [target, mutate])

  const regenerate = (pairingPhone?: string) => {
    const numberId =
      result?.number.id ?? (target.mode === 'existing' ? target.number.id : undefined)
    connect.mutate({ numberId, ...(pairingPhone ? { pairingPhone } : {}) })
  }

  if (connect.isError && !result) {
    const e = errorText(connect.error, numbersLimit)
    return (
      <div className="grid gap-5">
        <InlineNotice tone="destructive" icon={<AlertTriangle />} title={e.title}>
          {e.text}
        </InlineNotice>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="outline" onClick={onClose}>
            Cerrar
          </Button>
          {!isPlanLimit(connect.error) && (
            <Button onClick={() => (target.mode === 'new' ? connect.reset() : regenerate())}>
              Intentar de nuevo
            </Button>
          )}
        </div>
      </div>
    )
  }

  if (!result) {
    if (target.mode === 'existing') return <Generating />
    return (
      <SetupForm
        pending={connect.isPending}
        onCancel={onClose}
        onSubmit={(input) => connect.mutate(input)}
      />
    )
  }

  return (
    <QrLinking
      result={result}
      pollMs={pollMs}
      regenerating={connect.isPending}
      onRegenerate={() => regenerate()}
      onClose={onClose}
    />
  )
}

function Generating() {
  return (
    <div className="grid justify-items-center gap-3 py-10 text-center" role="status">
      <span className="skeleton-surface size-48 rounded-2xl" aria-hidden="true" />
      <p className="text-muted-foreground text-sm">Generando el código QR…</p>
    </div>
  )
}

function SetupForm({
  pending,
  onCancel,
  onSubmit,
}: {
  pending: boolean
  onCancel: () => void
  onSubmit: (input: ConnectInput) => void
}) {
  const [name, setName] = useState('')
  const [usePairing, setUsePairing] = useState(false)
  const [phone, setPhone] = useState('')
  const [error, setError] = useState<string | undefined>()
  const pairingId = useId()

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const input: ConnectInput = {}
    if (name.trim()) input.name = name.trim()
    if (usePairing) {
      const e164 = normalizePhone(phone)
      if (!e164) {
        setError('Escribe el celular del WhatsApp que vas a conectar')
        return
      }
      input.pairingPhone = e164
    }
    onSubmit(input)
  }

  return (
    <form className="grid gap-5" onSubmit={submit} noValidate>
      <FormField
        label="Nombre de la bandeja"
        description="Para reconocerla en el panel. Ej.: Ventas, Arriendos, Sede norte."
      >
        <Input
          value={name}
          maxLength={80}
          placeholder="WhatsApp"
          onChange={(e) => setName(e.target.value)}
        />
      </FormField>
      <div className="grid gap-3 rounded-xl border bg-muted/30 p-3.5">
        <div className="flex items-start gap-2.5">
          <Checkbox
            id={pairingId}
            checked={usePairing}
            onCheckedChange={(v) => setUsePairing(v === true)}
            className="mt-0.5"
          />
          <Label htmlFor={pairingId} className="font-normal leading-snug">
            No puedo escanear: prefiero vincular con un código de 8 caracteres
          </Label>
        </div>
        {usePairing && (
          <FormField label="Celular del WhatsApp que vas a conectar" error={error}>
            <PhoneField value={phone} onChange={setPhone} />
          </FormField>
        )}
      </div>
      <p className="text-muted-foreground text-xs">
        Recomendado: un número dedicado al negocio con WhatsApp Business activo en el celular.
      </p>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onCancel} disabled={pending}>
          Cancelar
        </Button>
        <Button type="submit" loading={pending}>
          <QrCode />
          {usePairing ? 'Generar código' : 'Generar código QR'}
        </Button>
      </div>
    </form>
  )
}
