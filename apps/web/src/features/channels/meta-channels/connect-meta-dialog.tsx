import { zodResolver } from '@hookform/resolvers/zod'
import {
  type ConnectResult,
  connectResultSchema,
  type MessagingChannel,
  messagingChannelSchema,
} from '@inmobiliaria/contracts'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Plug, PlugZap } from 'lucide-react'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { CopyButton } from '@/components/shared/copy-button'
import { SegmentedControl } from '@/components/shared/segmented-control'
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
import { InlineNotice } from '@/features/settings/components/settings-section'
import { settingsKeys } from '@/features/settings/keys'
import { api } from '@/lib/api-client'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { CHANNEL_LABEL, ChannelGlyph } from '../channel-icon'
import type { MetaType } from './meta-copy'

const optionalId = z
  .string()
  .trim()
  .regex(/^(\d{5,30})?$/, 'Debe ser un número de 5 a 30 dígitos')
const optionalSecret = z
  .string()
  .trim()
  .refine((v) => v === '' || v.length >= 8, 'Mínimo 8 caracteres')

const formSchema = z.object({
  loginType: z.enum(['instagram', 'facebook']),
  accessToken: z.string().trim().min(20, 'Pega el token de acceso completo'),
  igUserId: optionalId,
  pageId: optionalId,
  appSecret: optionalSecret,
  appId: optionalId,
  verifyToken: optionalSecret,
})
type FormValues = z.infer<typeof formSchema>

export function ConnectMetaDialog({
  type,
  channel,
  onClose,
}: {
  type: MetaType
  channel: MessagingChannel | null
  onClose: () => void
}) {
  const qc = useQueryClient()
  const [result, setResult] = useState<ConnectResult | null>(null)
  const [shared, setShared] = useState<string | null>(channel?.sharedWebhookUrl ?? null)
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      loginType: 'instagram',
      accessToken: '',
      igUserId: '',
      pageId: '',
      appSecret: '',
      appId: '',
      verifyToken: '',
    },
  })
  const loginType = form.watch('loginType')
  const needsPage = type === 'messenger' || loginType === 'facebook'
  const { errors } = form.formState

  const connect = useMutation({
    mutationFn: async (v: FormValues) => {
      const target =
        channel ??
        (await api.post('/v1/channels', { provider: type }, { schema: messagingChannelSchema }))
      setShared(target.sharedWebhookUrl)
      const opt = (s: string) => (s ? s : undefined)
      const body =
        type === 'instagram'
          ? {
              provider: 'instagram' as const,
              loginType: v.loginType,
              accessToken: v.accessToken,
              igUserId: opt(v.igUserId),
              pageId: v.loginType === 'facebook' ? opt(v.pageId) : undefined,
              appSecret: opt(v.appSecret),
              appId: opt(v.appId),
              verifyToken: opt(v.verifyToken),
            }
          : {
              provider: 'messenger' as const,
              pageId: v.pageId,
              accessToken: v.accessToken,
              appSecret: opt(v.appSecret),
              appId: opt(v.appId),
              verifyToken: opt(v.verifyToken),
            }
      return api.post(`/v1/channels/${target.id}/connect`, body, { schema: connectResultSchema })
    },
    meta: { silentError: true },
    onSuccess: (r) => setResult(r),
    onError: (e) => toast.error(e instanceof Error ? e.message : 'No se pudo conectar el canal'),
    onSettled: () => void qc.invalidateQueries({ queryKey: settingsKeys.whatsapp.all }),
  })

  const onSubmit = form.handleSubmit((v) => {
    if (needsPage && !v.pageId) {
      form.setError('pageId', { message: 'Escribe el id de la página de Facebook' })
      return
    }
    connect.mutate(v)
  })

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ChannelGlyph channel={type} className="size-5" />
            Conectar {CHANNEL_LABEL[type]}
          </DialogTitle>
          <DialogDescription>
            Verificamos las credenciales con Meta y suscribimos{' '}
            {type === 'instagram' ? 'la cuenta' : 'la página'} a tu app para recibir los mensajes.
            Se guardan cifradas.
          </DialogDescription>
        </DialogHeader>

        {result ? (
          <div className="grid gap-4">
            {result.status === 'connected' ? (
              <InlineNotice tone="success" icon={<PlugZap />} title="Conectado">
                {result.phoneNumber ?? CHANNEL_LABEL[type]} ya puede recibir y responder mensajes.
              </InlineNotice>
            ) : (
              <InlineNotice tone="warning" icon={<AlertTriangle />} title="Credenciales guardadas">
                {result.lastError ?? 'Revisa la configuración del webhook.'}
              </InlineNotice>
            )}
            <div className="grid gap-2">
              <p className="font-medium text-sm">Configura el webhook en Meta for Developers</p>
              <ol className="grid list-decimal gap-1.5 pl-5 text-muted-foreground text-sm">
                <li>
                  Tu app →{' '}
                  {type === 'instagram'
                    ? 'Instagram → Configuración de la API'
                    : 'Messenger → Configuración'}{' '}
                  → Webhooks.
                </li>
                <li>
                  Pega la URL de devolución de llamada y el token de verificación; pulsa "Verificar
                  y guardar".
                </li>
                <li>
                  Suscribe los campos messages, messaging_postbacks, message_reactions y
                  message_echoes.
                </li>
              </ol>
              <CopyRow label="URL del webhook" value={result.webhookUrl} />
              {result.verifyToken ? (
                <>
                  <CopyRow label="Token de verificación" value={result.verifyToken} highlight />
                  <p className="flex items-center gap-1.5 text-warning-foreground text-xs dark:text-warning">
                    <AlertTriangle className="size-3.5" aria-hidden="true" />
                    Cópialo ahora: por seguridad no lo volveremos a mostrar.
                  </p>
                </>
              ) : (
                <p className="text-muted-foreground text-xs">
                  Usa el token de verificación que escribiste.
                </p>
              )}
              {shared && (
                <p className="text-muted-foreground text-xs">
                  Si usas la app de la plataforma, la URL compartida es{' '}
                  <code className="font-mono">{shared}</code>.
                </p>
              )}
            </div>
            <DialogFooter>
              <Button onClick={onClose}>Listo</Button>
            </DialogFooter>
          </div>
        ) : (
          <form id="meta-connect-form" noValidate onSubmit={onSubmit} className="grid gap-4">
            <fieldset disabled={connect.isPending} className="grid gap-4">
              {type === 'instagram' && (
                <div className="grid gap-1.5">
                  <span className="font-medium text-xs">Inicio de sesión de la app</span>
                  <SegmentedControl
                    label="Tipo de inicio de sesión"
                    value={loginType}
                    onChange={(v) => form.setValue('loginType', v)}
                    options={[
                      { value: 'instagram', label: 'Con Instagram' },
                      { value: 'facebook', label: 'Con página de Facebook' },
                    ]}
                    size="sm"
                  />
                </div>
              )}
              <FormField
                label={
                  type === 'messenger' || loginType === 'facebook'
                    ? 'Token de acceso de la página'
                    : 'Token de acceso de Instagram'
                }
                description={
                  type === 'messenger' || loginType === 'facebook'
                    ? 'Token de la página (usuario del sistema o token de larga duración) con pages_messaging.'
                    : 'Token de la cuenta profesional con instagram_business_manage_messages (dura 60 días: renuévalo).'
                }
                error={errors.accessToken?.message}
              >
                <PasswordInput autoComplete="off" {...form.register('accessToken')} />
              </FormField>
              <div className="grid gap-4 sm:grid-cols-2">
                {needsPage && (
                  <FormField label="Id de la página" error={errors.pageId?.message}>
                    <Input inputMode="numeric" autoComplete="off" {...form.register('pageId')} />
                  </FormField>
                )}
                {type === 'instagram' && (
                  <FormField
                    label="Id de la cuenta de Instagram (opcional)"
                    description="Si lo dejas vacío lo leemos de Meta."
                    error={errors.igUserId?.message}
                  >
                    <Input inputMode="numeric" autoComplete="off" {...form.register('igUserId')} />
                  </FormField>
                )}
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField
                  label="Secreto de la app (opcional)"
                  description="Verifica la firma de los webhooks. Vacío = el del servidor."
                  error={errors.appSecret?.message}
                >
                  <PasswordInput autoComplete="off" {...form.register('appSecret')} />
                </FormField>
                <FormField
                  label="Id de la app (opcional)"
                  description="Para reconocer los mensajes que envía el Empleado IA."
                  error={errors.appId?.message}
                >
                  <Input inputMode="numeric" autoComplete="off" {...form.register('appId')} />
                </FormField>
              </div>
              <FormField
                label="Token de verificación (opcional)"
                description="Si lo dejas vacío lo generamos por ti."
                error={errors.verifyToken?.message}
              >
                <Input autoComplete="off" {...form.register('verifyToken')} />
              </FormField>
            </fieldset>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                Cancelar
              </Button>
              <Button type="submit" disabled={connect.isPending}>
                <Plug />
                {connect.isPending ? 'Verificando…' : 'Verificar y conectar'}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}

function CopyRow({
  label,
  value,
  highlight,
}: {
  label: string
  value: string
  highlight?: boolean
}) {
  return (
    <div className="grid gap-1.5">
      <span className="font-medium text-xs">{label}</span>
      <div
        className={cn(
          'flex items-center gap-2 rounded-xl border bg-muted/40 p-1.5 pl-3',
          highlight && 'border-gold/50 bg-gold/10',
        )}
      >
        <code className="min-w-0 flex-1 truncate font-mono text-xs">{value}</code>
        <CopyButton value={value} label={`Copiar ${label.toLowerCase()}`} />
      </div>
    </div>
  )
}
