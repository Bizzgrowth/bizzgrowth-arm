import {
  type IntegrationKind,
  type IntegrationStatus,
  type IntegrationTestResult,
  integrationStatusSchema,
  integrationTestResultSchema,
} from '@inmobiliaria/contracts'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, PlugZap, Power, PowerOff, Settings2, Trash2, XCircle } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { useState } from 'react'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { formatRelative } from '@/components/shared/formatters'
import { QueryErrorState } from '@/components/shared/query-error-state'
import { RowActionsMenu } from '@/components/shared/row-actions-menu'
import type { SectionProps } from '@/components/shared/sectioned-page'
import { ActionContextMenu, tidyEntries } from '@/components/ui/action-menu'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { SimpleTooltip } from '@/components/ui/tooltip'
import { IntegrationSyncPanel } from '@/features/external-sync/components/integration-sync-panel'
import { DataNote } from '@/features/settings/components/data-note'
import { IntegrationSheet } from '@/features/settings/components/integration-sheet'
import { SettingsSection, TabSkeleton } from '@/features/settings/components/settings-section'
import { errorMessage } from '@/features/settings/form-utils'
import { INTEGRATION_FIELDS, INTEGRATION_ORDER } from '@/features/settings/integration-fields'
import { integrationsQuery } from '@/features/settings/queries'
import { api } from '@/lib/api-client'
import { cn } from '@/lib/utils'
import { ease, staggerContainer, staggerItem } from '@/motion/presets'
import { VoiceTestDetails } from '../components/voice-test-details'

/** Estado de la tarjeta en lenguaje simple. */
function connectionState(s: IntegrationStatus): {
  label: string
  variant: 'success' | 'secondary' | 'warning'
  ok: boolean
} {
  if (s.configured) return { label: 'Conectada', variant: 'success', ok: true }
  if (s.source === 'tenant') {
    return s.enabled
      ? { label: 'Faltan datos', variant: 'warning', ok: false }
      : { label: 'Desactivada', variant: 'secondary', ok: false }
  }
  return { label: 'Sin conectar', variant: 'secondary', ok: false }
}

const key = integrationsQuery.queryKey
type List = { items: IntegrationStatus[] }

export default function IntegrationsTab({ canManage }: SectionProps) {
  const qc = useQueryClient()
  const query = useQuery(integrationsQuery)
  const [editing, setEditing] = useState<IntegrationStatus | null>(null)
  const [removing, setRemoving] = useState<IntegrationStatus | null>(null)
  const [tests, setTests] = useState<Partial<Record<IntegrationKind, IntegrationTestResult>>>({})

  const replace = (s: IntegrationStatus) =>
    qc.setQueryData<List>(key, (d) =>
      d ? { items: d.items.map((x) => (x.kind === s.kind ? s : x)) } : d,
    )

  const toggle = useMutation({
    mutationFn: ({ kind, enabled }: { kind: IntegrationKind; enabled: boolean }) =>
      api.put(`/v1/integrations/${kind}`, { enabled }, { schema: integrationStatusSchema }),
    onMutate: async ({ kind, enabled }) => {
      await qc.cancelQueries({ queryKey: key })
      const previous = qc.getQueryData<List>(key)
      qc.setQueryData<List>(key, (d) =>
        d ? { items: d.items.map((x) => (x.kind === kind ? { ...x, enabled } : x)) } : d,
      )
      return { previous }
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.previous) qc.setQueryData(key, ctx.previous)
    },
    onSuccess: replace,
  })

  const test = useMutation({
    mutationFn: (kind: IntegrationKind) =>
      api.post(`/v1/integrations/${kind}/test`, undefined, { schema: integrationTestResultSchema }),
    meta: { silentError: true },
    onSuccess: (r, kind) => setTests((t) => ({ ...t, [kind]: r })),
    onError: (e, kind) =>
      setTests((t) => ({ ...t, [kind]: { ok: false, message: errorMessage(e) } })),
  })

  const remove = useMutation({
    mutationFn: (kind: IntegrationKind) =>
      api.delete(`/v1/integrations/${kind}`, { schema: integrationStatusSchema }),
    meta: { successMessage: 'Configuración eliminada' },
    onSuccess: (s) => {
      replace(s)
      setTests((t) => ({ ...t, [s.kind]: undefined }))
    },
  })

  if (query.isPending) return <TabSkeleton rows={4} />
  if (query.isError) return <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
  const byKind = new Map(query.data.items.map((s) => [s.kind, s]))

  return (
    <SettingsSection
      title="Servicios disponibles"
      description="Conecta tus servicios con pocos datos: pulsa «Conectar», pega lo que te pide y al guardar probamos la conexión. Las credenciales se guardan cifradas y nunca se vuelven a mostrar."
      readOnly={!canManage}
    >
      <m.ul
        className="grid gap-4 md:grid-cols-2"
        variants={staggerContainer(0.05)}
        initial="hidden"
        animate="visible"
        aria-label="Integraciones"
      >
        {INTEGRATION_ORDER.map((kind) => {
          const s = byKind.get(kind)
          if (!s) return null
          const meta = INTEGRATION_FIELDS[kind]
          const Icon = meta.icon
          const result = tests[kind]
          const testing = test.isPending && test.variables === kind
          const state = connectionState(s)
          const entries = tidyEntries([
            canManage && {
              type: 'item',
              id: 'edit',
              icon: <Settings2 />,
              label: s.source === 'tenant' ? 'Editar' : 'Conectar',
              onSelect: () => setEditing(s),
            },
            canManage && {
              type: 'item',
              id: 'test',
              icon: <PlugZap />,
              label: 'Probar conexión',
              disabled: testing || s.source === 'none',
              onSelect: () => test.mutate(kind),
            },
            canManage && {
              type: 'item',
              id: 'toggle',
              icon: s.enabled ? <Power /> : <PowerOff />,
              label: s.enabled ? 'Deshabilitar' : 'Habilitar',
              disabled: s.source === 'none',
              onSelect: () => toggle.mutate({ kind, enabled: !s.enabled }),
            },
            canManage && s.source === 'tenant' && { type: 'separator', id: 'sep-delete' },
            canManage &&
              s.source === 'tenant' && {
                type: 'item',
                id: 'delete',
                icon: <Trash2 />,
                label: 'Eliminar configuración',
                destructive: true,
                onSelect: () => setRemoving(s),
              },
          ])
          return (
            <ActionContextMenu key={kind} entries={entries}>
              <m.li
                variants={staggerItem}
                className="grid content-start gap-4 rounded-2xl border bg-card p-4 transition-shadow duration-300 hover:shadow-md"
              >
                <div className="flex items-start gap-3">
                  <span
                    className={cn(
                      'flex size-11 shrink-0 items-center justify-center rounded-xl transition-colors duration-300',
                      s.configured
                        ? 'bg-primary/10 text-primary'
                        : 'bg-muted text-muted-foreground',
                    )}
                  >
                    <Icon className="size-5" aria-hidden="true" />
                  </span>
                  <div className="grid flex-1 gap-1">
                    <p className="font-semibold text-sm">{s.label}</p>
                    <p className="text-muted-foreground text-xs leading-relaxed">
                      {meta.description}
                    </p>
                  </div>
                  <SimpleTooltip
                    label={s.enabled ? 'Deshabilitar' : 'Habilitar'}
                    disabled={!canManage}
                  >
                    {/* El disparador del tooltip pisaba `data-state` del interruptor (se veía
                      apagado y sin color): va envuelto. */}
                    <span className="inline-flex">
                      <Switch
                        checked={s.enabled}
                        disabled={!canManage || s.source === 'none'}
                        aria-label={`Habilitar ${s.label}`}
                        onCheckedChange={(enabled) => toggle.mutate({ kind, enabled })}
                      />
                    </span>
                  </SimpleTooltip>
                  <RowActionsMenu
                    entries={entries}
                    label={`Más acciones de ${s.label}`}
                    className="-mt-1 -mr-1.5"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={state.variant}>
                    {state.ok ? <CheckCircle2 /> : <XCircle />}
                    {state.label}
                  </Badge>
                  {s.source === 'env' && (
                    <SimpleTooltip label="Usa la cuenta configurada en el servidor. Conecta la tuya para usar tus propias credenciales.">
                      <Badge variant="outline">Del servidor</Badge>
                    </SimpleTooltip>
                  )}
                  {s.updatedAt && (
                    <span className="text-muted-foreground text-xs">
                      Actualizada {formatRelative(s.updatedAt)}
                    </span>
                  )}
                </div>
                {meta.note && <DataNote text={meta.note} />}
                {(kind === 'wasi' || kind === 'notion') &&
                  s.source === 'tenant' &&
                  s.configured && (
                    <IntegrationSyncPanel status={s} provider={kind} canManage={canManage} />
                  )}
                <AnimatePresence initial={false}>
                  {result && (
                    <m.p
                      key={`${result.ok}-${result.message}`}
                      initial={{ opacity: 0, y: -4 }}
                      animate={{
                        opacity: 1,
                        y: 0,
                        transition: { duration: 0.25, ease: ease.outExpo },
                      }}
                      exit={{ opacity: 0 }}
                      role="status"
                      className={cn(
                        'flex items-start gap-1.5 rounded-lg px-3 py-2 text-xs',
                        result.ok
                          ? 'bg-success/10 text-success'
                          : 'bg-destructive/8 text-destructive',
                      )}
                    >
                      {result.ok ? (
                        <CheckCircle2 className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                      ) : (
                        <XCircle className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                      )}
                      {result.message}
                    </m.p>
                  )}
                </AnimatePresence>
                {result?.ok && result.voice && <VoiceTestDetails catalog={result.voice} />}
                {canManage && (
                  <div className="flex flex-wrap items-center gap-2 border-t pt-3">
                    <Button
                      size="sm"
                      variant={s.configured ? 'outline' : 'default'}
                      onClick={() => setEditing(s)}
                    >
                      <Settings2 />
                      {s.source === 'tenant' ? 'Editar' : 'Conectar'}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => test.mutate(kind)}
                      loading={testing}
                      disabled={s.source === 'none'}
                    >
                      {!testing && <PlugZap />}
                      Probar conexión
                    </Button>
                  </div>
                )}
              </m.li>
            </ActionContextMenu>
          )
        })}
      </m.ul>
      {canManage && (
        <>
          <IntegrationSheet
            status={editing}
            onOpenChange={(o) => !o && setEditing(null)}
            onSaved={(saved) => {
              // Guardar y comprobar de una vez: el resultado queda a la vista en la tarjeta.
              setTests((t) => ({ ...t, [saved.kind]: undefined }))
              if (saved.configured) test.mutate(saved.kind)
            }}
          />
          <ConfirmDialog
            open={removing !== null}
            onOpenChange={(o) => !o && setRemoving(null)}
            title={`¿Eliminar la configuración de ${removing?.label ?? ''}?`}
            description="Se borran la configuración y las credenciales de tu inmobiliaria. Si el servidor tiene una configuración global, se usará esa."
            confirmLabel="Eliminar"
            destructive
            loading={remove.isPending}
            onConfirm={() =>
              removing && remove.mutate(removing.kind, { onSettled: () => setRemoving(null) })
            }
          />
        </>
      )}
    </SettingsSection>
  )
}
