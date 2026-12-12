import {
  type ApiKey,
  type ApiKeyCreated,
  apiKeyCreatedSchema,
  apiKeySchema,
} from '@inmobiliaria/contracts'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BookOpen, KeyRound, Plus } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { lazy, Suspense, useState } from 'react'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { formatDate, formatRelative } from '@/components/shared/formatters'
import { QueryErrorState } from '@/components/shared/query-error-state'
import { RowActionsMenu } from '@/components/shared/row-actions-menu'
import type { SectionProps } from '@/components/shared/sectioned-page'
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
import { SettingsSection, TabSkeleton } from '@/features/settings/components/settings-section'
import { apiKeysQuery } from '@/features/settings/queries'
import { api } from '@/lib/api-client'
import { listItem, spring } from '@/motion/presets'
import { WebhooksSection } from '../api-webhooks-section'
import { CreateApiKeyDialog, EditApiKeyDialog, SecretDialog } from './key-dialogs'
import { apiKeyEntries } from './key-entries'
import { key, type List, SCOPE_LABELS } from './key-form'

export { CreateApiKeyDialog } from './key-dialogs'

const ApiReference = lazy(() =>
  import('../../components/api-reference').then((mod) => ({ default: mod.ApiReference })),
)

function keyState(k: ApiKey): { label: string; variant: 'success' | 'secondary' | 'warning' } {
  if (!k.isActive) return { label: 'Revocada', variant: 'secondary' }
  if (k.expiresAt && new Date(k.expiresAt).getTime() < Date.now())
    return { label: 'Vencida', variant: 'warning' }
  return { label: 'Activa', variant: 'success' }
}

type Pending = { kind: 'revoke' | 'delete' | 'rotate'; key: ApiKey }

export default function ApiKeysTab({ canManage }: SectionProps) {
  const qc = useQueryClient()
  const query = useQuery(apiKeysQuery)
  const [createOpen, setCreateOpen] = useState(false)
  const [docsOpen, setDocsOpen] = useState(false)
  const [editing, setEditing] = useState<ApiKey | null>(null)
  const [pending, setPending] = useState<Pending | null>(null)
  const [rotated, setRotated] = useState<ApiKeyCreated | null>(null)

  const replace = (k: ApiKey) =>
    qc.setQueryData<List>(key, (d) =>
      d ? { items: d.items.map((x) => (x.id === k.id ? k : x)) } : d,
    )

  const revoke = useMutation({
    mutationFn: (id: string) =>
      api.post(`/v1/api-keys/${id}/revoke`, undefined, { schema: apiKeySchema }),
    meta: { successMessage: 'API key revocada: deja de funcionar de inmediato' },
    onSuccess: replace,
  })
  const rotate = useMutation({
    mutationFn: (id: string) =>
      api.post(`/v1/api-keys/${id}/rotate`, undefined, { schema: apiKeyCreatedSchema }),
    onSuccess: (res) => {
      // A la caché va SIN la clave en claro.
      const { key: _secret, ...stored } = res
      replace(stored)
      setRotated(res)
    },
  })
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/v1/api-keys/${id}`),
    meta: { successMessage: 'API key eliminada' },
    onSuccess: (_d, id) =>
      qc.setQueryData<List>(key, (d) => (d ? { items: d.items.filter((x) => x.id !== id) } : d)),
  })

  if (query.isPending) return <TabSkeleton rows={2} />
  if (query.isError) return <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
  const keys = query.data.items

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <SettingsSection
        title="Tus claves de API"
        description="Claves para conectar tus propios sistemas (sitio web, CRM, formularios) con la API. Úsalas en la cabecera Authorization: Bearer imb_…"
        readOnly={!canManage}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setDocsOpen(true)}>
              <BookOpen />
              Documentación
            </Button>
            {canManage && (
              <Button onClick={() => setCreateOpen(true)}>
                <Plus />
                Crear API key
              </Button>
            )}
          </div>
        }
      >
        {keys.length === 0 ? (
          <EmptyState
            titleAs="h4"
            icon={KeyRound}
            title="No tienes API keys"
            description="Crea una clave para integrar otros sistemas con tu inmobiliaria."
          />
        ) : (
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-2" aria-label="API keys">
            <AnimatePresence initial={false}>
              {keys.map((k) => {
                const state = keyState(k)
                const entries = apiKeyEntries(k, canManage, {
                  edit: setEditing,
                  pending: setPending,
                })
                return (
                  <ActionContextMenu key={k.id} entries={entries}>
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
                        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-gold/20 text-gold-foreground dark:text-gold">
                          <KeyRound className="size-5" aria-hidden="true" />
                        </span>
                        <div className="grid min-w-0 gap-1">
                          <p className="flex flex-wrap items-center gap-2 font-medium text-sm">
                            {k.name}
                            <Badge variant={state.variant}>{state.label}</Badge>
                          </p>
                          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground text-xs">
                            <code className="rounded bg-muted px-1.5 py-0.5 font-mono">
                              imb_{k.keyPrefix}…
                            </code>
                            <span>{k.scopes.map((s) => SCOPE_LABELS[s]).join(' · ')}</span>
                            <span>{k.rateLimitPerMinute}/min</span>
                            <span>
                              {k.lastUsedAt
                                ? `Último uso ${formatRelative(k.lastUsedAt)}`
                                : 'Sin uso'}
                            </span>
                            {k.expiresAt && <span>Vence {formatDate(k.expiresAt)}</span>}
                          </p>
                        </div>
                      </div>
                      <RowActionsMenu entries={entries} label={`Más acciones de ${k.name}`} />
                    </m.li>
                  </ActionContextMenu>
                )
              })}
            </AnimatePresence>
          </ul>
        )}
        <Sheet open={docsOpen} onOpenChange={setDocsOpen}>
          <SheetContent className="w-full max-w-2xl overflow-y-auto sm:max-w-2xl">
            <SheetHeader>
              <SheetTitle>Documentación de la API</SheetTitle>
              <SheetDescription>
                Endpoints disponibles con API key, con ejemplos listos para copiar.
              </SheetDescription>
            </SheetHeader>
            <div className="px-5 pb-6">
              <Suspense fallback={<Skeleton className="h-64 w-full rounded-xl" />}>
                <ApiReference />
              </Suspense>
            </div>
          </SheetContent>
        </Sheet>
        {canManage && (
          <>
            <CreateApiKeyDialog open={createOpen} onOpenChange={setCreateOpen} />
            <EditApiKeyDialog apiKey={editing} onClose={() => setEditing(null)} />
            <SecretDialog
              created={rotated}
              title="Clave rotada"
              onClose={() => setRotated(null)}
              description="El secreto anterior dejó de funcionar. Actualiza tus sistemas con el nuevo."
            />
            <ConfirmDialog
              open={pending?.kind === 'rotate'}
              onOpenChange={(o) => !o && setPending(null)}
              title={`¿Rotar "${pending?.key.name ?? ''}"?`}
              description="Se genera un secreto nuevo y el actual deja de funcionar de inmediato. Los permisos y el límite se conservan."
              confirmLabel="Rotar clave"
              loading={rotate.isPending}
              onConfirm={() =>
                pending && rotate.mutate(pending.key.id, { onSettled: () => setPending(null) })
              }
            />
            <ConfirmDialog
              open={pending?.kind === 'revoke'}
              onOpenChange={(o) => !o && setPending(null)}
              title={`¿Revocar "${pending?.key.name ?? ''}"?`}
              description="Los sistemas que la usan dejarán de tener acceso de inmediato. No se puede reactivar."
              confirmLabel="Revocar"
              destructive
              loading={revoke.isPending}
              onConfirm={() =>
                pending && revoke.mutate(pending.key.id, { onSettled: () => setPending(null) })
              }
            />
            <ConfirmDialog
              open={pending?.kind === 'delete'}
              onOpenChange={(o) => !o && setPending(null)}
              title={`¿Eliminar "${pending?.key.name ?? ''}"?`}
              description="Se borra definitivamente junto con su historial de uso."
              confirmLabel="Eliminar"
              destructive
              loading={remove.isPending}
              onConfirm={() =>
                pending && remove.mutate(pending.key.id, { onSettled: () => setPending(null) })
              }
            />
          </>
        )}
      </SettingsSection>
      <WebhooksSection canManage={canManage} />
    </div>
  )
}
