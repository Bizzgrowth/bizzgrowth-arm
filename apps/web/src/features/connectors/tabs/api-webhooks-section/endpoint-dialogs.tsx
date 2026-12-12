import { zodResolver } from '@hookform/resolvers/zod'
import {
  WEBHOOK_EVENT_GROUPS,
  WEBHOOK_EVENT_LABELS,
  WEBHOOK_EVENT_TYPES,
  type WebhookEndpoint,
  type WebhookEndpointCreated,
  type WebhookEventType,
  webhookEndpointCreatedSchema,
  webhookEndpointSchema,
  webhookEventTypeSchema,
} from '@inmobiliaria/contracts'
import { useMutation } from '@tanstack/react-query'
import { AlertTriangle, Send, ShieldCheck } from 'lucide-react'
import { m } from 'motion/react'
import { Controller, useForm } from 'react-hook-form'
import { z } from 'zod'
import { CopyButton } from '@/components/shared/copy-button'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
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
import { Label } from '@/components/ui/label'
import { InlineNotice } from '@/features/settings/components/settings-section'
import { api } from '@/lib/api-client'
import { toast } from '@/lib/toast'
import { ease } from '@/motion/presets'
import type { Revealed } from './queries'

// --- Crear / editar ------------------------------------------------------------------------

const formSchema = z.object({
  url: z
    .string()
    .trim()
    .min(1, 'Escribe la URL del endpoint')
    .max(2000, 'Máximo 2000 caracteres')
    .regex(/^https?:\/\/[^\s/?#]+\S*$/i, 'Escribe una URL completa (https://…)'),
  description: z.string().trim().max(200, 'Máximo 200 caracteres'),
  events: z.array(webhookEventTypeSchema).min(1, 'Elige al menos un evento'),
})
type FormValues = z.infer<typeof formSchema>

function EventsPicker({
  value,
  onChange,
  error,
}: {
  value: WebhookEventType[]
  onChange: (v: WebhookEventType[]) => void
  error?: string
}) {
  const has = (e: WebhookEventType) => value.includes(e)
  return (
    <fieldset className="grid gap-3">
      <legend className="mb-1 flex w-full items-center justify-between gap-2 font-medium text-sm">
        Eventos
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7"
          onClick={() =>
            onChange(value.length === WEBHOOK_EVENT_TYPES.length ? [] : [...WEBHOOK_EVENT_TYPES])
          }
        >
          {value.length === WEBHOOK_EVENT_TYPES.length ? 'Quitar todos' : 'Elegir todos'}
        </Button>
      </legend>
      <div className="grid gap-3 sm:grid-cols-2">
        {WEBHOOK_EVENT_GROUPS.map((g) => {
          const all = g.events.every(has)
          const some = g.events.some(has)
          const groupId = `wh-group-${g.label}`
          return (
            <div key={g.label} className="grid content-start gap-2 rounded-xl border p-3">
              <div className="flex items-center gap-2">
                <Checkbox
                  id={groupId}
                  checked={all ? true : some ? 'indeterminate' : false}
                  onCheckedChange={(c) =>
                    onChange(
                      c === true
                        ? [...new Set([...value, ...g.events])]
                        : value.filter((x) => !g.events.includes(x)),
                    )
                  }
                />
                <Label htmlFor={groupId} className="font-semibold">
                  {g.label}
                </Label>
              </div>
              <div className="grid gap-1.5 pl-6">
                {g.events.map((e) => (
                  <div key={e} className="flex items-center gap-2">
                    <Checkbox
                      id={`wh-${e}`}
                      checked={has(e)}
                      onCheckedChange={(c) =>
                        onChange(c === true ? [...value, e] : value.filter((x) => x !== e))
                      }
                    />
                    <Label htmlFor={`wh-${e}`} className="font-normal">
                      {WEBHOOK_EVENT_LABELS[e]}
                    </Label>
                  </div>
                ))}
              </div>
            </div>
          )
        })}
      </div>
      {error && (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      )}
    </fieldset>
  )
}

export function EndpointDialog({
  open,
  endpoint = null,
  onClose,
  onCreated,
  onSaved,
}: {
  open: boolean
  endpoint?: WebhookEndpoint | null
  onClose: () => void
  onCreated?: (created: WebhookEndpointCreated) => void
  onSaved?: (endpoint: WebhookEndpoint) => void
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} dirty="auto">
      <DialogContent className="max-w-2xl">
        {open && (
          <EndpointForm
            key={endpoint?.id ?? 'new'}
            endpoint={endpoint}
            onCancel={onClose}
            onCreated={onCreated}
            onSaved={onSaved}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function EndpointForm({
  endpoint,
  onCancel,
  onCreated,
  onSaved,
}: {
  endpoint: WebhookEndpoint | null
  onCancel: () => void
  onCreated?: (created: WebhookEndpointCreated) => void
  onSaved?: (endpoint: WebhookEndpoint) => void
}) {
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      url: endpoint?.url ?? '',
      description: endpoint?.description ?? '',
      events: endpoint?.events ?? ['lead.created', 'appointment.created', 'escalation.created'],
    },
  })
  const save = useMutation({
    mutationFn: async (v: FormValues) => {
      const payload = { url: v.url, description: v.description || null, events: v.events }
      return endpoint
        ? {
            kind: 'saved' as const,
            data: await api.patch(`/v1/webhook-endpoints/${endpoint.id}`, payload, {
              schema: webhookEndpointSchema,
            }),
          }
        : {
            kind: 'created' as const,
            data: await api.post('/v1/webhook-endpoints', payload, {
              schema: webhookEndpointCreatedSchema,
            }),
          }
    },
    meta: { silentError: true },
    onSuccess: (r) => {
      if (r.kind === 'created') onCreated?.(r.data)
      else {
        toast.success('Webhook actualizado')
        onSaved?.(r.data)
      }
    },
    onError: (e) => form.setError('url', { message: e.message }),
  })
  const { errors } = form.formState
  const formId = endpoint ? 'webhook-edit-form' : 'webhook-create-form'
  return (
    <div className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{endpoint ? 'Editar webhook' : 'Crear webhook'}</DialogTitle>
        <DialogDescription>
          Usa una URL https de tu servidor. No se aceptan direcciones de redes internas.
        </DialogDescription>
      </DialogHeader>
      <form
        id={formId}
        noValidate
        onSubmit={form.handleSubmit((v) => save.mutate(v))}
        className="grid gap-4"
      >
        <FormField label="URL del endpoint" error={errors.url?.message}>
          <Input
            type="url"
            inputMode="url"
            autoComplete="off"
            placeholder="https://tu-crm.com/webhooks/inmo"
            {...form.register('url')}
          />
        </FormField>
        <FormField label="Descripción (opcional)" error={errors.description?.message}>
          <Input placeholder="CRM de ventas" {...form.register('description')} />
        </FormField>
        <Controller
          control={form.control}
          name="events"
          render={({ field }) => (
            <EventsPicker
              value={field.value}
              onChange={field.onChange}
              error={errors.events?.message}
            />
          )}
        />
      </form>
      <DialogFooter>
        <Button variant="outline" onClick={onCancel}>
          Cancelar
        </Button>
        <Button type="submit" form={formId} loading={save.isPending}>
          {endpoint ? 'Guardar' : 'Crear webhook'}
        </Button>
      </DialogFooter>
    </div>
  )
}

/** Secreto visible UNA vez (crear o rotar). Vive solo en estado local. */
export function SecretDialog({
  revealed,
  onClose,
  onTest,
  testing = false,
}: {
  revealed: Revealed | null
  onClose: () => void
  /** «Enviar prueba» desde aquí mismo (al crear): comprueba la URL y la firma sin salir. */
  onTest?: () => void
  testing?: boolean
}) {
  return (
    <Dialog open={revealed !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        {revealed && (
          <m.div
            initial={{ opacity: 0, scale: 0.97 }}
            animate={{ opacity: 1, scale: 1, transition: { duration: 0.3, ease: ease.outExpo } }}
            className="grid gap-4"
          >
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <ShieldCheck className="size-5 text-success" aria-hidden="true" />
                {revealed.title}
              </DialogTitle>
              <DialogDescription>{revealed.description}</DialogDescription>
            </DialogHeader>
            <div className="grid gap-2 rounded-2xl border-2 border-gold/60 bg-gold/10 p-4">
              <span className="font-medium text-xs uppercase tracking-wide">Secreto de firma</span>
              <div className="flex items-start gap-2">
                <code
                  data-testid="webhook-secret"
                  className="min-w-0 flex-1 break-all font-mono text-sm leading-relaxed"
                >
                  {revealed.created.secret}
                </code>
                <CopyButton value={revealed.created.secret} label="Copiar secreto" />
              </div>
            </div>
            <InlineNotice tone="warning" icon={<AlertTriangle />} title="Cópialo ahora">
              No podrás volver a verlo. Si lo pierdes, rótalo desde el menú del webhook.
            </InlineNotice>
            <DialogFooter>
              {onTest && (
                <Button variant="outline" onClick={onTest} loading={testing}>
                  {!testing && <Send />}
                  Enviar prueba
                </Button>
              )}
              <Button onClick={onClose}>Ya lo copié</Button>
            </DialogFooter>
          </m.div>
        )}
      </DialogContent>
    </Dialog>
  )
}
