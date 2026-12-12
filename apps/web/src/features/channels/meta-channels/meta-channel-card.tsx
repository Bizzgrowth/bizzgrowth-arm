import {
  type ChannelVerifyResult,
  channelStatusSchema,
  channelVerifyResultSchema,
  type MessagingChannel,
} from '@inmobiliaria/contracts'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Activity, AlertTriangle, Plug, RefreshCw, Trash2, Unplug } from 'lucide-react'
import { useState } from 'react'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { formatRelative } from '@/components/shared/formatters'
import { RowActionsMenu } from '@/components/shared/row-actions-menu'
import { ActionContextMenu, tidyEntries } from '@/components/ui/action-menu'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { settingsKeys } from '@/features/settings/keys'
import { api } from '@/lib/api-client'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { CHANNEL_LABEL, CHANNEL_TONE, ChannelGlyph } from '../channel-icon'
import { receptionSince } from '../whatsapp/copy'
import { ConnectMetaDialog } from './connect-meta-dialog'
import { COPY, type MetaType, STATUS } from './meta-copy'

export function MetaChannelCard({
  type,
  channel,
  canManage,
}: {
  type: MetaType
  channel: MessagingChannel | null
  canManage: boolean
}) {
  const qc = useQueryClient()
  const [connecting, setConnecting] = useState(false)
  const [pending, setPending] = useState<'disconnect' | 'delete' | null>(null)
  const invalidate = () => void qc.invalidateQueries({ queryKey: settingsKeys.whatsapp.all })

  const verify = useMutation({
    mutationFn: (id: string) =>
      api.post(`/v1/channels/${id}/verify`, undefined, { schema: channelVerifyResultSchema }),
    meta: { silentError: true },
    onSuccess: (r: ChannelVerifyResult) => {
      if (r.ok) toast.success(`Conexión verificada${r.account ? `: ${r.account}` : ''}`)
      else toast.error(r.error ?? 'No se pudo verificar la conexión')
    },
    onError: (e) =>
      toast.error(e instanceof Error ? e.message : 'No se pudo verificar la conexión'),
    onSettled: invalidate,
  })
  const disconnect = useMutation({
    mutationFn: (id: string) =>
      api.post(`/v1/channels/${id}/disconnect`, undefined, { schema: channelStatusSchema }),
    meta: { successMessage: 'Canal desconectado' },
    onSettled: invalidate,
  })
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/v1/channels/${id}`),
    meta: { successMessage: 'Canal eliminado' },
    onSettled: invalidate,
  })

  const copy = COPY[type]
  const status = channel ? STATUS[channel.status] : null
  const connected = channel?.status === 'connected'
  const entries = tidyEntries([
    canManage && {
      type: 'item',
      id: 'connect',
      icon: connected ? <RefreshCw /> : <Plug />,
      label: connected ? 'Reconectar' : 'Conectar',
      onSelect: () => setConnecting(true),
    },
    canManage &&
      !!channel?.hasCredentials && {
        type: 'item',
        id: 'verify',
        icon: <Activity />,
        label: verify.isPending ? 'Probando…' : 'Probar',
        disabled: verify.isPending,
        onSelect: () => channel && verify.mutate(channel.id),
      },
    canManage &&
      !!channel &&
      connected && {
        type: 'item',
        id: 'disconnect',
        icon: <Unplug />,
        label: 'Desconectar',
        onSelect: () => setPending('disconnect'),
      },
    canManage && !!channel && { type: 'separator', id: 'sep-delete' },
    canManage &&
      !!channel && {
        type: 'item',
        id: 'delete',
        icon: <Trash2 />,
        label: 'Eliminar',
        destructive: true,
        onSelect: () => setPending('delete'),
      },
  ])
  return (
    <ActionContextMenu entries={entries}>
      <li
        className={cn(
          'grid min-w-0 content-start gap-3 rounded-2xl border bg-card p-4 shadow-xs',
          connected && 'border-success/30',
        )}
      >
        <div className="flex items-center gap-3">
          <span
            className={cn(
              'flex size-11 shrink-0 items-center justify-center rounded-xl',
              CHANNEL_TONE[type],
            )}
          >
            <ChannelGlyph channel={type} className="size-5" />
          </span>
          <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <p className="font-semibold text-sm">{copy.title}</p>
            <Badge variant={status?.variant ?? 'secondary'}>
              {status?.label ?? 'Sin conectar'}
            </Badge>
          </div>
          <RowActionsMenu entries={entries} label={`Más acciones de ${copy.title}`} />
        </div>
        <p className="text-muted-foreground text-xs">{copy.description}</p>

        {channel?.hasCredentials ? (
          <dl className="grid grid-cols-2 gap-2 text-xs">
            <div className="grid min-w-0 gap-0.5">
              <dt className="text-muted-foreground">
                {type === 'instagram' ? 'Cuenta' : 'Página'}
              </dt>
              <dd className="truncate font-medium">{channel.accountHandle ?? '—'}</dd>
            </div>
            <div className="grid gap-0.5">
              <dt className="text-muted-foreground">Conectado</dt>
              <dd className="font-medium">
                {channel.connectedAt ? formatRelative(channel.connectedAt) : '—'}
              </dd>
            </div>
            {type === 'instagram' && channel.token && (
              // el token de Instagram dura 60 días y se renueva solo (job diario).
              <div className="col-span-2 grid gap-0.5">
                <dt className="text-muted-foreground">Acceso de Instagram</dt>
                <dd className="font-medium">
                  {channel.token.expiresAt
                    ? `Se renueva solo · vence ${formatRelative(channel.token.expiresAt)}`
                    : 'Se renueva solo cada semana (primera renovación a las 24 h)'}
                </dd>
              </div>
            )}
          </dl>
        ) : (
          <ul className="grid list-disc gap-1 pl-5 text-muted-foreground text-xs">
            {copy.needs.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        )}

        {channel?.token?.refreshError && !channel.lastError && (
          <p className="flex items-start gap-1.5 rounded-lg bg-warning/10 px-3 py-2 text-warning-foreground text-xs dark:text-warning">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 break-words">
              No se pudo renovar el acceso: {channel.token.refreshError}. Lo reintentamos mañana; si
              sigue fallando, reconecta la cuenta.
            </span>
          </p>
        )}
        {channel?.downSince && !connected && (
          <p
            className="flex items-start gap-1.5 rounded-lg bg-destructive/8 px-3 py-2 text-destructive text-xs"
            data-channel-down
          >
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0">
              <strong className="font-semibold">
                Se desconectó solo (desde {receptionSince(channel.downSince)}).
              </strong>{' '}
              Ya se avisó al equipo.{' '}
              {canManage ? 'Vuelve a conectarlo.' : 'Un administrador debe volver a conectarlo.'}
            </span>
          </p>
        )}
        {channel?.lastError && (
          <p className="flex items-start gap-1.5 rounded-lg bg-destructive/8 px-3 py-2 text-destructive text-xs">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 break-words">{channel.lastError}</span>
          </p>
        )}

        {canManage && (
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant={connected ? 'outline' : 'default'}
              onClick={() => setConnecting(true)}
            >
              {connected ? <RefreshCw /> : <Plug />}
              {connected ? 'Reconectar' : 'Conectar'}
            </Button>
          </div>
        )}

        {connecting && (
          <ConnectMetaDialog type={type} channel={channel} onClose={() => setConnecting(false)} />
        )}
        <ConfirmDialog
          open={pending === 'disconnect'}
          onOpenChange={(o) => !o && setPending(null)}
          title={`¿Desconectar ${CHANNEL_LABEL[type]}?`}
          description="El Empleado IA dejará de responder por este canal hasta que lo vuelvas a conectar. Las conversaciones se conservan."
          confirmLabel="Desconectar"
          destructive
          loading={disconnect.isPending}
          onConfirm={() =>
            channel && disconnect.mutate(channel.id, { onSettled: () => setPending(null) })
          }
        />
        <ConfirmDialog
          open={pending === 'delete'}
          onOpenChange={(o) => !o && setPending(null)}
          title={`¿Eliminar el canal de ${CHANNEL_LABEL[type]}?`}
          description="Se quita la suscripción de la app en Meta y se borran las credenciales guardadas. Los leads y sus conversaciones no se eliminan."
          confirmLabel="Eliminar canal"
          destructive
          loading={remove.isPending}
          onConfirm={() =>
            channel && remove.mutate(channel.id, { onSettled: () => setPending(null) })
          }
        />
      </li>
    </ActionContextMenu>
  )
}
