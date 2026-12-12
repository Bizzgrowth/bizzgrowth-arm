import type { AiProviderStatus } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, KeyRound, Power, PowerOff, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { formatRelative } from '@/components/shared/formatters'
import { RowActionsMenu } from '@/components/shared/row-actions-menu'
import { ActionContextMenu, tidyEntries } from '@/components/ui/action-menu'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import { aiModelsQuery, useRemoveProviderKey, useToggleProvider } from './api'
import { Balance } from './balance'
import { PROVIDER_DOT } from './format'
import { KeyForm } from './key-form'
import { ModelOptions, modelText, splitModels } from './model-options'
import { ModelUsage } from './model-usage'
import { bucketOf, type Period } from './period'
import { ProviderCheck } from './provider-check'
import { ProviderSpend } from './provider-spend'

function StatusBadge({ s }: { s: AiProviderStatus }) {
  if (!s.hasKey) return <Badge variant="secondary">Sin clave</Badge>
  if (!s.enabled) return <Badge variant="secondary">Apagado</Badge>
  if (s.lastError) return <Badge variant="destructive">Con error</Badge>
  return (
    <Badge variant="success">
      <CheckCircle2 aria-hidden="true" />
      Conectado
    </Badge>
  )
}

/** Tarjeta de un proveedor: clave, estado, saldo en vivo, modelos y consumo del elegido. */
export function ProviderCard({ status: s, period }: { status: AiProviderStatus; period: Period }) {
  const [editingKey, setEditingKey] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [modelId, setModelId] = useState<string | undefined>()
  const models = useQuery(aiModelsQuery(s.provider, s.hasKey))
  const remove = useRemoveProviderKey(s.provider)
  const toggle = useToggleProvider(s.provider)
  const list = models.data?.models ?? []
  const selected =
    list.find((m) => m.id === modelId) ?? splitModels(s.provider, list).usable[0] ?? list[0]
  const switchId = `ai-enabled-${s.provider}`

  const entries = tidyEntries([
    s.hasKey && {
      type: 'item',
      id: 'change-key',
      icon: <KeyRound />,
      label: 'Cambiar clave',
      onSelect: () => setEditingKey(true),
    },
    s.hasKey && {
      type: 'item',
      id: 'toggle',
      icon: s.enabled ? <Power /> : <PowerOff />,
      label: s.enabled ? 'Dejar de usarlo' : 'Usarlo',
      disabled: toggle.isPending,
      onSelect: () => toggle.mutate(!s.enabled),
    },
    s.hasKey && { type: 'separator', id: 'sep-remove' },
    s.hasKey && {
      type: 'item',
      id: 'remove',
      icon: <Trash2 />,
      label: 'Quitar clave',
      destructive: true,
      onSelect: () => setRemoving(true),
    },
  ])

  return (
    <ActionContextMenu entries={entries}>
      <Card className="gap-4 p-5" aria-label={s.label}>
        <div className="flex items-start justify-between gap-3">
          <div className="grid min-w-0 gap-1">
            <h3 className="flex items-center gap-2 font-display font-semibold text-base">
              <span className={cn('size-2.5 shrink-0 rounded-full', PROVIDER_DOT[s.provider])} />
              {s.label}
            </h3>
            <p className="text-muted-foreground text-xs">
              {s.hasKey && s.verifiedAt
                ? `Clave ••••${s.keyLast4} · comprobada ${formatRelative(s.verifiedAt)}`
                : 'Pega una clave para usarlo en la cadena de respaldo'}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <StatusBadge s={s} />
            {s.hasKey && (
              <>
                <Label htmlFor={switchId} className="sr-only">
                  {`Usar ${s.label}`}
                </Label>
                <Switch
                  id={switchId}
                  checked={s.enabled}
                  disabled={toggle.isPending}
                  onCheckedChange={(v) => toggle.mutate(v)}
                />
              </>
            )}
            <RowActionsMenu
              entries={entries}
              label={`Acciones de ${s.label}`}
              className="-mr-1.5"
            />
          </div>
        </div>

        {s.lastError && (
          <p className="flex items-start gap-2 rounded-lg bg-destructive/5 px-3 py-2 text-destructive text-sm">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            {s.lastError}
          </p>
        )}

        {!s.hasKey || editingKey ? (
          <KeyForm
            provider={s.provider}
            label={s.label}
            replacing={s.hasKey}
            onDone={() => setEditingKey(false)}
          />
        ) : (
          <div className="flex flex-wrap gap-2">
            <ProviderCheck provider={s.provider} />
          </div>
        )}

        {s.hasKey && (
          <>
            {s.balanceSupported ? (
              <Balance provider={s.provider} enabled={s.hasKey} />
            ) : (
              <ProviderSpend provider={s.provider} label={s.label} />
            )}
            <div className="grid gap-2">
              <Label htmlFor={`ai-model-${s.provider}`}>Modelos disponibles</Label>
              {models.isPending ? (
                <Skeleton className="h-10 w-full" />
              ) : models.isError ? (
                <p className="text-destructive text-sm">{models.error.message}</p>
              ) : (
                <Select value={selected?.id} onValueChange={setModelId}>
                  <SelectTrigger id={`ai-model-${s.provider}`}>
                    <SelectValue placeholder="Elige un modelo" />
                  </SelectTrigger>
                  <SelectContent>
                    <ModelOptions
                      provider={s.provider}
                      models={list}
                      describe={(m) => `${modelText(m)}${m.price ? '' : ' (sin precio)'}`}
                    />
                  </SelectContent>
                </Select>
              )}
            </div>
            {selected && (
              <ModelUsage
                provider={s.provider}
                model={selected}
                period={period}
                bucket={bucketOf(period)}
              />
            )}
          </>
        )}

        <ConfirmDialog
          open={removing}
          onOpenChange={setRemoving}
          destructive
          title={`¿Quitar la clave de ${s.label}?`}
          description={
            s.inChain
              ? 'Sus modelos salen de la cadena de respaldo. Si era el único, la IA usará la configuración del servidor.'
              : 'Se borra la clave guardada. Puedes volver a conectarla cuando quieras.'
          }
          confirmLabel="Quitar clave"
          loading={remove.isPending}
          onConfirm={() => remove.mutate(undefined, { onSettled: () => setRemoving(false) })}
        />
      </Card>
    </ActionContextMenu>
  )
}
