import {
  type WebhookEndpoint,
  webhookDeliverySchema,
  webhookEndpointCreatedSchema,
  webhookEndpointSchema,
} from '@inmobiliaria/contracts'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, BookOpen, History, Plus, Webhook } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { type ReactNode, useState } from 'react'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { formatRelative } from '@/components/shared/formatters'
import { QueryErrorState } from '@/components/shared/query-error-state'
import { RowActionsMenu } from '@/components/shared/row-actions-menu'
import { ActionContextMenu } from '@/components/ui/action-menu'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { InlineNotice, SettingsSection } from '@/features/settings/components/settings-section'
import { api } from '@/lib/api-client'
import { toast } from '@/lib/toast'
import { listItem, spring } from '@/motion/presets'
import { WebhookSignatureDocs } from '../api-webhooks-docs'
import { DeliveriesSheet } from './deliveries-sheet'
import { EndpointDialog, SecretDialog } from './endpoint-dialogs'
import { endpointEntries } from './endpoint-entries'
import {
  endpointState,
  type List,
  type Pending,
  type Revealed,
  webhookEndpointsQuery,
  webhookKeys,
} from './queries'

/*
 * Webhooks salientes dentro de Configuración → API keys: lista de endpoints, crear y
 * editar (URL + eventos), secreto visible UNA vez (crear/rotar), enviar prueba, desactivar /
 * reactivar e historial de entregas con reenvío. Todo solo admin (la API responde 404 al resto).
 * El secreto vive solo en el estado del diálogo: nunca en la caché de TanStack Query.
 */

export { webhookEndpointsQuery, webhookKeys } from './queries'

export function WebhooksSection({ canManage }: { canManage: boolean }) {
  const qc = useQueryClient()
  const query = useQuery(webhookEndpointsQuery)
  const [createOpen, setCreateOpen] = useState(false)
  const [docsOpen, setDocsOpen] = useState(false)
  const [editing, setEditing] = useState<WebhookEndpoint | null>(null)
  const [pending, setPending] = useState<Pending | null>(null)
  const [revealed, setRevealed] = useState<Revealed | null>(null)
  const [history, setHistory] = useState<WebhookEndpoint | null>(null)

  const replace = (e: WebhookEndpoint) =>
    qc.setQueryData<List>(webhookKeys.list(), (d) =>
      d ? { items: d.items.map((x) => (x.id === e.id ? e : x)) } : d,
    )

  const rotate = useMutation({
    mutationFn: (id: string) =>
      api.post(`/v1/webhook-endpoints/${id}/rotate-secret`, undefined, {
        schema: webhookEndpointCreatedSchema,
      }),
    onSuccess: (res) => {
      const { secret: _secret, ...stored } = res
      replace(stored)
      setRevealed({
        title: 'Secreto rotado',
        description:
          'Durante 24 h firmamos con el nuevo y con el anterior para que actualices tu servidor sin cortes.',
        created: res,
      })
    },
  })
  const toggle = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      api.patch(`/v1/webhook-endpoints/${id}`, { enabled }, { schema: webhookEndpointSchema }),
    onSuccess: (e) => {
      replace(e)
      toast.success(e.status === 'active' ? 'Webhook reactivado' : 'Webhook desactivado')
    },
  })
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/v1/webhook-endpoints/${id}`),
    meta: { successMessage: 'Webhook eliminado' },
    onSuccess: (_d, id) =>
      qc.setQueryData<List>(webhookKeys.list(), (d) =>
        d ? { items: d.items.filter((x) => x.id !== id) } : d,
      ),
  })
  const test = useMutation({
    mutationFn: (id: string) =>
      api.post(`/v1/webhook-endpoints/${id}/test`, undefined, { schema: webhookDeliverySchema }),
    meta: { silentError: true },
    onSuccess: (d) => {
      void qc.invalidateQueries({ queryKey: webhookKeys.all })
      if (d.status === 'succeeded') {
        toast.success(`Prueba entregada (HTTP ${d.responseStatus} · ${d.durationMs ?? 0} ms)`)
      } else {
        toast.error(`La prueba falló: ${d.lastError ?? 'sin respuesta'}`)
      }
    },
    onError: (e) => toast.error(e.message),
  })

  const actions = (
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" onClick={() => setDocsOpen(true)}>
        <BookOpen />
        Verificar firma
      </Button>
      {canManage && (
        <Button onClick={() => setCreateOpen(true)}>
          <Plus />
          Crear webhook
        </Button>
      )}
    </div>
  )

  let body: ReactNode
  if (query.isPending) {
    body = (
      <div className="grid gap-2" role="status" aria-busy="true" aria-label="Cargando webhooks">
        <Skeleton className="h-16 rounded-xl" />
      </div>
    )
  } else if (query.isError) {
    body = <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
  } else if (query.data.items.length === 0) {
    body = (
      <EmptyState
        titleAs="h4"
        icon={Webhook}
        title="No tienes webhooks"
        description="Crea uno para que tu CRM o tu sitio reciban los leads, citas y escalaciones al instante."
      />
    )
  } else {
    body = (
      <ul className="grid grid-cols-[minmax(0,1fr)] gap-2" aria-label="Webhooks">
        <AnimatePresence initial={false}>
          {query.data.items.map((e) => {
            const state = endpointState(e)
            const entries = endpointEntries(e, canManage, {
              history: setHistory,
              edit: setEditing,
              pending: setPending,
              test: (id) => test.mutate(id),
              reactivate: (id) => toggle.mutate({ id, enabled: true }),
              testing: test.isPending,
            })
            return (
              <ActionContextMenu key={e.id} entries={entries}>
                <m.li
                  layout
                  variants={listItem}
                  initial="hidden"
                  animate="visible"
                  exit="exit"
                  transition={spring.layout}
                  className="flex flex-col gap-3 rounded-xl border p-3 sm:flex-row sm:items-center"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                      <Webhook className="size-5" aria-hidden="true" />
                    </span>
                    <div className="grid min-w-0 gap-1">
                      <p className="flex min-w-0 flex-wrap items-center gap-2 font-medium text-sm">
                        <span className="min-w-0 truncate font-mono text-[0.8125rem]" title={e.url}>
                          {e.url}
                        </span>
                        <Badge variant={state.variant}>{state.label}</Badge>
                      </p>
                      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground text-xs">
                        {e.description && <span className="truncate">{e.description}</span>}
                        <span>
                          {e.events.length} {e.events.length === 1 ? 'evento' : 'eventos'}
                        </span>
                        <code className="rounded bg-muted px-1.5 py-0.5 font-mono">
                          {e.secretPrefix}…
                        </code>
                        <span>
                          {e.lastSuccessAt
                            ? `Última entrega ${formatRelative(e.lastSuccessAt)}`
                            : 'Sin entregas aún'}
                        </span>
                        {e.consecutiveFailures > 0 && (
                          <span className="text-destructive">
                            {e.consecutiveFailures} fallos seguidos
                          </span>
                        )}
                      </p>
                    </div>
                  </div>
                  <div className="flex gap-1 pl-13 sm:pl-0">
                    <Button variant="outline" size="sm" onClick={() => setHistory(e)}>
                      <History />
                      Entregas
                    </Button>
                    <RowActionsMenu entries={entries} label={`Más acciones del webhook ${e.url}`} />
                  </div>
                </m.li>
              </ActionContextMenu>
            )
          })}
        </AnimatePresence>
      </ul>
    )
  }

  const disabledByFailures = query.data?.items.some(
    (e) => e.status === 'disabled' && e.disabledReason === 'failures',
  )

  return (
    <SettingsSection
      title="Webhooks"
      description="Avisamos a tus sistemas al instante cuando llega un lead, se agenda una cita o hay una escalación. Cada envío va firmado con un secreto propio del webhook."
      readOnly={!canManage}
      actions={actions}
      contentClassName="grid gap-3"
    >
      {disabledByFailures && (
        <InlineNotice tone="destructive" icon={<AlertTriangle />} title="Hay webhooks desactivados">
          Dejaron de responder varias veces seguidas. Revisa tu servidor, usa "Enviar prueba" y
          reactívalos desde sus acciones.
        </InlineNotice>
      )}
      {body}
      <Sheet open={docsOpen} onOpenChange={setDocsOpen}>
        <SheetContent className="w-full max-w-2xl overflow-y-auto sm:max-w-2xl">
          <SheetHeader>
            <SheetTitle>Verificar la firma de los webhooks</SheetTitle>
            <SheetDescription>
              Comprueba que cada envío viene de Bizzgrowth ARM y no fue alterado.
            </SheetDescription>
          </SheetHeader>
          <div className="px-5 pb-6">
            <WebhookSignatureDocs />
          </div>
        </SheetContent>
      </Sheet>
      <DeliveriesSheet endpoint={history} canManage={canManage} onClose={() => setHistory(null)} />
      {canManage && (
        <>
          <EndpointDialog
            open={createOpen}
            onClose={() => setCreateOpen(false)}
            onCreated={(created) => {
              const { secret: _secret, ...stored } = created
              qc.setQueryData<List>(webhookKeys.list(), (d) =>
                d ? { items: [stored, ...d.items] } : d,
              )
              setCreateOpen(false)
              setRevealed({
                title: 'Webhook creado',
                description:
                  'Guarda este secreto en tu servidor para verificar la firma de cada envío. Luego envía una prueba para comprobar que tu servidor responde.',
                created,
                offerTest: true,
              })
            }}
          />
          <EndpointDialog
            open={editing !== null}
            endpoint={editing}
            onClose={() => setEditing(null)}
            onSaved={(e) => {
              replace(e)
              setEditing(null)
            }}
          />
          <SecretDialog
            revealed={revealed}
            onClose={() => setRevealed(null)}
            onTest={revealed?.offerTest ? () => test.mutate(revealed.created.id) : undefined}
            testing={test.isPending}
          />
          <ConfirmDialog
            open={pending?.kind === 'rotate'}
            onOpenChange={(o) => !o && setPending(null)}
            title="¿Rotar el secreto?"
            description="Se genera uno nuevo. El actual seguirá firmando 24 h más para que actualices tu servidor."
            confirmLabel="Rotar secreto"
            loading={rotate.isPending}
            onConfirm={() =>
              pending && rotate.mutate(pending.endpoint.id, { onSettled: () => setPending(null) })
            }
          />
          <ConfirmDialog
            open={pending?.kind === 'disable'}
            onOpenChange={(o) => !o && setPending(null)}
            title="¿Desactivar el webhook?"
            description="Dejaremos de enviarle eventos hasta que lo reactives. Los eventos de mientras no se reenvían solos."
            confirmLabel="Desactivar"
            loading={toggle.isPending}
            onConfirm={() =>
              pending &&
              toggle.mutate(
                { id: pending.endpoint.id, enabled: false },
                { onSettled: () => setPending(null) },
              )
            }
          />
          <ConfirmDialog
            open={pending?.kind === 'delete'}
            onOpenChange={(o) => !o && setPending(null)}
            title="¿Eliminar el webhook?"
            description="Se borra junto con su historial de entregas. No se puede deshacer."
            confirmLabel="Eliminar"
            destructive
            loading={remove.isPending}
            onConfirm={() =>
              pending && remove.mutate(pending.endpoint.id, { onSettled: () => setPending(null) })
            }
          />
        </>
      )}
    </SettingsSection>
  )
}
