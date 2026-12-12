import {
  AI_ALERT_MAX_TARGETS,
  AI_ALERT_TARGET_KIND_LABELS,
  AI_ALERT_TOPIC_LABELS,
  type AiAlertDeliveryStatus,
  type AiAlertTarget,
} from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { Mail, MessageCircle, Pencil, Send, Trash2, Users } from 'lucide-react'
import { type FormEvent, type ReactNode, useState } from 'react'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { formatPhone } from '@/components/shared/phone-input'
import { RowActionsMenu } from '@/components/shared/row-actions-menu'
import { ActionContextMenu, tidyEntries } from '@/components/ui/action-menu'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { toast } from '@/lib/toast'
import {
  type AlertScope,
  alertsQuery,
  useDeleteTarget,
  useTestTarget,
  useUpdateTarget,
} from './api'
import { TargetForm } from './target-form'
import { offeredTopics, TopicPicker } from './topic-picker'

const ICON = { email: Mail, whatsapp: MessageCircle, group: Users } as const

const TEST_RESULT: Record<AiAlertDeliveryStatus, [boolean, string]> = {
  sent: [true, 'Prueba enviada: revisa que haya llegado'],
  failed: [false, 'No se pudo enviar la prueba'],
  not_configured: [false, 'El correo no está configurado en el servidor'],
  no_channel: [false, 'No hay un número de WhatsApp conectado (QR) para enviarla'],
  disabled: [false, 'El destino está apagado: enciéndelo para probarlo'],
}

function TargetRow({
  scope,
  target: x,
  viaTenantId,
}: {
  scope: AlertScope
  target: AiAlertTarget
  viaTenantId?: string | null
}) {
  const [editing, setEditing] = useState(false)
  const startEdit = () => {
    setValue(x.value)
    setLabel(x.label ?? '')
    setTopics(x.topics)
    setError(null)
    setEditing(true)
  }
  const [deleting, setDeleting] = useState(false)
  const [value, setValue] = useState(x.value)
  const [label, setLabel] = useState(x.label ?? '')
  const [topics, setTopics] = useState(x.topics)
  const [error, setError] = useState<string | null>(null)
  const update = useUpdateTarget(scope)
  const remove = useDeleteTarget(scope)
  const test = useTestTarget(scope)
  const Icon = ICON[x.kind]
  const switchId = `alert-${x.id}`
  const shown = x.kind === 'whatsapp' ? formatPhone(x.value) : x.value
  // En la plataforma, la prueba a WhatsApp sale por la línea elegida arriba: sin ella no hay por dónde.
  const noLine = scope === 'platform' && x.kind !== 'email' && !viaTenantId

  const save = (e: FormEvent) => {
    e.preventDefault()
    update.mutate(
      { id: x.id, value, label: label.trim() || null, topics },
      { onSuccess: () => setEditing(false), onError: (err) => setError(err.message) },
    )
  }
  const runTest = () =>
    test.mutate(
      { id: x.id, tenantId: viaTenantId },
      {
        onSuccess: (r) => {
          const [ok, msg] = TEST_RESULT[r.status]
          ok ? toast.success(msg) : toast.error(msg)
        },
        onError: (err) => toast.error(err.message),
      },
    )

  const entries = tidyEntries([
    {
      type: 'item',
      id: 'test',
      icon: <Send />,
      label: 'Enviar prueba',
      disabled: noLine || test.isPending,
      onSelect: runTest,
    },
    { type: 'item', id: 'edit', icon: <Pencil />, label: 'Editar', onSelect: startEdit },
    { type: 'separator', id: 'sep-delete' },
    {
      type: 'item',
      id: 'delete',
      icon: <Trash2 />,
      label: 'Borrar',
      destructive: true,
      onSelect: () => setDeleting(true),
    },
  ])

  return (
    <ActionContextMenu entries={entries}>
      <li className="grid gap-3 px-4 py-3">
        <div className="flex items-center gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Icon className="size-4" aria-hidden="true" />
          </span>
          <div className="grid min-w-0 flex-1">
            <span className="truncate font-medium text-sm">{x.label || shown}</span>
            <span className="truncate text-muted-foreground text-xs">
              {AI_ALERT_TARGET_KIND_LABELS[x.kind]}
              {x.label ? ` · ${shown}` : ''}
            </span>
            <span className="text-pretty text-muted-foreground text-xs">
              {`Recibe: ${x.topics.map((t) => AI_ALERT_TOPIC_LABELS[t]).join(', ')}`}
            </span>
          </div>
          <Label htmlFor={switchId} className="text-muted-foreground text-xs">
            <span className="sr-only">{`Avisar a ${x.label || shown}: `}</span>
            {x.enabled ? 'Activo' : 'Apagado'}
          </Label>
          <Switch
            id={switchId}
            checked={x.enabled}
            disabled={update.isPending}
            onCheckedChange={(enabled) => update.mutate({ id: x.id, enabled })}
          />
          <RowActionsMenu entries={entries} label={`Acciones de ${x.label || shown}`} />
        </div>
        {editing ? (
          <form onSubmit={save} noValidate className="grid gap-3 sm:grid-cols-2">
            <Input aria-label="Destino" value={value} onChange={(e) => setValue(e.target.value)} />
            <Input
              aria-label="Nombre"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              maxLength={80}
              placeholder="Nombre (opcional)"
            />
            <TopicPicker
              value={topics}
              onChange={setTopics}
              topics={offeredTopics(scope, x.kind)}
              className="sm:col-span-2"
            />
            {error && <p className="text-destructive text-xs sm:col-span-2">{error}</p>}
            <div className="flex gap-2 sm:col-span-2">
              <Button type="submit" size="sm" loading={update.isPending}>
                Guardar
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>
                Cancelar
              </Button>
            </div>
          </form>
        ) : null}
        <ConfirmDialog
          open={deleting}
          onOpenChange={setDeleting}
          destructive
          title="¿Borrar este destino?"
          description={`${x.label || x.value} deja de recibir los avisos.`}
          confirmLabel="Borrar"
          loading={remove.isPending}
          onConfirm={() => remove.mutate(x.id, { onSettled: () => setDeleting(false) })}
        />
      </li>
    </ActionContextMenu>
  )
}

/**
 * Lista de destinos de los avisos: agregar, editar, encender/apagar, probar y borrar. Lo que se
 * guarda aplica en el siguiente aviso (la API los lee en cada envío).
 */
export function TargetsManager({
  scope,
  viaTenantId,
  header,
}: {
  scope: AlertScope
  /** Plataforma: inmobiliaria cuyo número envía las pruebas de WhatsApp. */
  viaTenantId?: string | null
  header?: ReactNode
}) {
  const q = useQuery(alertsQuery(scope))
  if (q.isPending) return <Skeleton className="h-40 w-full rounded-xl" />
  if (q.isError) return <p className="text-destructive text-sm">{q.error.message}</p>
  const { targets, emailConfigured } = q.data
  return (
    <div className="grid gap-4">
      {header}
      {!emailConfigured && (
        <p className="rounded-xl bg-muted/60 px-3 py-2.5 text-sm">
          Correo no configurado en el servidor: los avisos por correo no saldrán hasta que se
          configure. WhatsApp sí funciona.
        </p>
      )}
      {targets.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          Aún no hay destinos. Agrega un correo, un celular o un grupo de WhatsApp.
        </p>
      ) : (
        <ul className="divide-y rounded-xl border">
          {targets.map((x) => (
            <TargetRow key={x.id} scope={scope} target={x} viaTenantId={viaTenantId} />
          ))}
        </ul>
      )}
      <TargetForm
        scope={scope}
        full={targets.length >= AI_ALERT_MAX_TARGETS}
        emailConfigured={emailConfigured}
      />
    </div>
  )
}
