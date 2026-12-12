import type { AssistantNodeId, AssistantState } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { useBlocker } from '@tanstack/react-router'
import { Send, Undo2 } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { formatDateTime } from '@/components/shared/formatters'
import { QueryErrorState } from '@/components/shared/query-error-state'
import { useContractPermission } from '@/components/shared/use-contract-permission'
import { Button } from '@/components/ui/button'
import { DiscardChangesDialog } from '@/components/ui/dialog'
import { PageHeader } from '@/components/ui/page-header'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList } from '@/components/ui/tabs'
import { toast } from '@/lib/toast'
import { assistantStateQuery, assistantVersionsQuery, useDiscardDraft } from './api'
import { BotSwitch } from './components/bot-switch'
import { NodeEditor } from './components/node-editor'
import { FlowView } from './flow-view'
import {
  AssistantSectionContents,
  AssistantTabTriggers,
  useAssistantTabs,
} from './sections/section-tabs'
import { AssistantSectionsOnlyPage } from './sections/sections-only-page'
import type { AssistantTab } from './tabs'
import type { TargetOption } from './test-chat/test-chat-panel'
import { TestView } from './test-chat/test-view'
import { TestChatProvider } from './test-chat/use-test-chat'
import { UsageView } from './usage-view'
import { usePublishedEvents } from './use-published-events'
import { PublishDialog } from './versions/publish-dialog'
import { VersionsView } from './versions/versions-view'
// Clases propias del módulo, fuera del CSS inicial del panel (ver el archivo).
import './assistant-config.css'

const NOTICES: Record<string, string> = {
  legacy_prompt_truncated:
    'Las instrucciones que tenías antes eran más largas que el tope de «Instrucciones adicionales» y se recortaron. Revísalas en Reglas y límites.',
  legacy_greeting_truncated:
    'El saludo que tenías antes era más largo que el tope de la guía de Bienvenida y se recortó.',
  invalid_fields_reset:
    'Algún ajuste guardado no era válido y volvió a su valor por defecto. Revisa los pasos marcados.',
}

type PageProps = {
  tab: AssistantTab
  onTabChange: (tab: AssistantTab) => void
}

/**
 * Módulo Empleado IA (ASISTENTE-CONFIGURABLE.md §6): con `assistant:configure`, ajustar cada
 * paso en un BORRADOR y publicarlo en caliente (nueva versión, sin desplegar), probarlo antes, ver
 * el historial, volver atrás y el consumo del mes. Además Conocimiento (documentos) y
 * Automatizaciones, cada una con su permiso; quien no configura solo ve las suyas.
 */
export function AssistantConfigPage({ tab, onTabChange }: PageProps) {
  const can = useContractPermission()
  const tabs = useAssistantTabs()
  const current = tabs.includes(tab) ? tab : (tabs[0] ?? 'flow')
  if (!can('assistant:configure')) {
    return <AssistantSectionsOnlyPage tabs={tabs} current={current} onTabChange={onTabChange} />
  }
  return <Configurator tab={current} tabs={tabs} onTabChange={onTabChange} />
}

function Configurator({ tab, tabs, onTabChange }: PageProps & { tabs: readonly AssistantTab[] }) {
  const query = useQuery(assistantStateQuery)
  usePublishedEvents()
  if (query.isPending) {
    return (
      <div
        className="grid gap-6"
        role="status"
        aria-busy="true"
        aria-label="Cargando el Empleado IA"
      >
        <Skeleton className="h-16 w-2/3 rounded-xl" />
        <Skeleton className="ac-canvas rounded-2xl" />
      </div>
    )
  }
  if (query.isError) return <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
  return (
    <TestChatProvider>
      <Loaded state={query.data} tab={tab} tabs={tabs} onTabChange={onTabChange} />
    </TestChatProvider>
  )
}

function Loaded({
  state,
  tab,
  tabs,
  onTabChange,
}: PageProps & { state: AssistantState; tabs: readonly AssistantTab[] }) {
  const [selected, setSelected] = useState<AssistantNodeId | null>(null)
  const [editorDirty, setEditorDirty] = useState(false)
  const [publishOpen, setPublishOpen] = useState(false)
  const [discardOpen, setDiscardOpen] = useState(false)
  const discard = useDiscardDraft()
  const versions = useQuery(assistantVersionsQuery(1))
  const pending = state.changedNodes.length

  // Cambios sin guardar en un nodo abierto: salir de la ruta (o cerrar la pestaña) pregunta antes.
  const blocker = useBlocker({
    shouldBlockFn: () => editorDirty,
    enableBeforeUnload: () => editorDirty,
    withResolver: true,
  })

  const testOptions = useMemo<TargetOption[]>(
    () => [
      { value: 'draft', label: 'Borrador' },
      ...(state.published
        ? [{ value: 'published' as const, label: `Publicada (v${state.published.number})` }]
        : []),
      ...(versions.data?.items ?? [])
        .filter((v) => !v.isPublished)
        .map((v) => ({ value: v.id, label: `Versión ${v.number}` })),
    ],
    [state.published, versions.data],
  )
  const onSelect = useCallback((id: AssistantNodeId) => setSelected(id), [])
  const onDirtyChange = useCallback((d: boolean) => setEditorDirty(d), [])

  return (
    <div className="grid grid-cols-1 gap-6">
      <PageHeader
        eyebrow="WhatsApp, Instagram y Messenger"
        title="Empleado IA"
        description="Cada paso es un nodo que puedes ajustar. Los cambios se guardan en un borrador y llegan a tus clientes cuando publicas."
        actions={
          <>
            <BotSwitch />
            {pending > 0 && (
              <Button variant="outline" onClick={() => setDiscardOpen(true)}>
                <Undo2 />
                Descartar
              </Button>
            )}
            <Button onClick={() => setPublishOpen(true)} disabled={pending === 0}>
              <Send />
              Publicar
            </Button>
          </>
        }
      />
      <StatusBar state={state} />
      {state.notices.map((n) => (
        <p
          key={n}
          role="status"
          className="rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm"
        >
          {NOTICES[n] ?? n}
        </p>
      ))}

      <Tabs value={tab} onValueChange={(v) => onTabChange(v as AssistantTab)}>
        <TabsList aria-label="Secciones del Empleado IA">
          <AssistantTabTriggers tabs={tabs} />
        </TabsList>
        <TabsContent value="flow">
          <FlowView
            state={state}
            selected={selected}
            onSelect={onSelect}
            testOptions={testOptions}
          />
        </TabsContent>
        <TabsContent value="test">
          <TestView options={testOptions} />
        </TabsContent>
        <TabsContent value="versions">
          <VersionsView state={state} />
        </TabsContent>
        <TabsContent value="usage">
          <UsageView />
        </TabsContent>
        <AssistantSectionContents tabs={tabs} />
      </Tabs>

      <NodeEditor
        node={selected}
        state={state}
        canEdit
        onClose={() => setSelected(null)}
        onDirtyChange={onDirtyChange}
      />
      <PublishDialog open={publishOpen} onOpenChange={setPublishOpen} state={state} />
      <ConfirmDialog
        open={discardOpen}
        onOpenChange={setDiscardOpen}
        destructive
        title="¿Descartar el borrador?"
        description={`Se pierden los cambios sin publicar de ${pending === 1 ? '1 paso' : `${pending} pasos`} y el borrador vuelve a la versión publicada.`}
        confirmLabel="Descartar cambios"
        loading={discard.isPending}
        onConfirm={() =>
          discard.mutate(state.draftRevision, {
            onSuccess: () => {
              toast.success('Borrador descartado')
              setDiscardOpen(false)
            },
            onError: (e) => toast.error(e instanceof Error ? e.message : 'No se pudo descartar'),
          })
        }
      />
      <DiscardChangesDialog
        open={blocker.status === 'blocked'}
        onKeepEditing={() => blocker.reset?.()}
        onDiscard={() => blocker.proceed?.()}
      />
    </div>
  )
}

function StatusBar({ state }: { state: AssistantState }) {
  const p = state.published
  const pending = state.changedNodes.length
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border bg-card px-4 py-3 text-sm shadow-xs">
      <span className="flex items-center gap-2">
        <span aria-hidden="true" className="size-2 rounded-full bg-success" />
        {p ? (
          <span>
            <span className="font-medium">En uso: versión {p.number}</span>
            <span className="text-muted-foreground">
              {' '}
              · {formatDateTime(p.createdAt)}
              {p.createdBy ? ` · ${p.createdBy.fullName}` : ''}
            </span>
          </span>
        ) : (
          <span className="font-medium">Valores por defecto (sin publicar)</span>
        )}
      </span>
      <span
        className={
          pending > 0
            ? 'flex items-center gap-1.5 rounded-full bg-warning/15 px-2.5 py-0.5 font-medium text-warning-foreground text-xs dark:text-warning'
            : 'text-muted-foreground text-xs'
        }
        aria-live="polite"
      >
        {pending > 0 && <span aria-hidden="true" className="size-1.5 rounded-full bg-warning" />}
        {pending === 0
          ? 'Sin cambios pendientes'
          : `${pending === 1 ? '1 paso' : `${pending} pasos`} con cambios sin publicar`}
      </span>
      {state.draftUpdatedAt && pending > 0 && (
        <span className="text-muted-foreground text-xs sm:ml-auto">
          Borrador guardado {formatDateTime(state.draftUpdatedAt)}
          {state.draftUpdatedBy ? ` por ${state.draftUpdatedBy.fullName}` : ''}
        </span>
      )}
    </div>
  )
}
