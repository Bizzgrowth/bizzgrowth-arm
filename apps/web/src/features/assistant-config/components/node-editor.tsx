import {
  ASSISTANT_NODE_META,
  type AssistantNodeId,
  type AssistantState,
} from '@inmobiliaria/contracts'
import { useQueryClient } from '@tanstack/react-query'
import { Lock, RotateCcw, TriangleAlert } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useIsMobile } from '@/components/shared/responsive-dialog'
import { Button } from '@/components/ui/button'
import { DiscardChangesDialog } from '@/components/ui/dialog'
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { queryKeys } from '@/lib/query-keys'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { assistantStateQuery, isDraftConflict, useSaveNode } from '../api'
import { GROUP_TONE, NODE_ICONS } from '../node-visuals'
import { nodeDefaults } from '../schema-fields'
import { useNodeForm } from '../use-node-form'
import { Guarantees } from './guarantees'
import { NodeFields } from './node-fields'

/*
 * Panel de UN nodo (hoja a la derecha en escritorio, cajón inferior en el celular): interruptor
 * activo/apagado, el formulario generado del esquema, las garantías fijas y «Guardar en el
 * borrador». Si otra persona guardó antes (409) ofrece recargar o guardar lo propio encima.
 * Cerrar con cambios sin guardar pide confirmación.
 */

export function NodeEditor({
  node,
  state,
  canEdit,
  onClose,
  onDirtyChange,
}: {
  node: AssistantNodeId | null
  state: AssistantState
  canEdit: boolean
  onClose: () => void
  onDirtyChange: (dirty: boolean) => void
}) {
  const mobile = useIsMobile()
  const [dirty, setDirty] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const open = node !== null
  // El último nodo sigue pintado mientras la hoja se cierra (sin saltos en la animación); cada
  // apertura monta un formulario nuevo (`opened` en la clave).
  const [shown, setShown] = useState<{ node: AssistantNodeId; opened: number } | null>(null)
  const [wasOpen, setWasOpen] = useState(false)
  // Estado derivado durante el render (patrón de React): sin un cuadro con el nodo anterior.
  if (open !== wasOpen || (node && shown && shown.node !== node)) {
    setWasOpen(open)
    if (node) setShown({ node, opened: (shown?.opened ?? 0) + 1 })
  }
  useEffect(() => onDirtyChange(open && dirty), [open, dirty, onDirtyChange])
  const close = (force = false) => {
    if (dirty && !force) setConfirming(true)
    else onClose()
  }
  const body = shown && (
    <EditorBody
      key={`${shown.node}-${shown.opened}`}
      node={shown.node}
      state={state}
      canEdit={canEdit}
      onDirty={setDirty}
      onSaved={() => close(true)}
      mobile={mobile}
    />
  )
  const confirm = (
    <DiscardChangesDialog
      open={confirming}
      onKeepEditing={() => setConfirming(false)}
      onDiscard={() => {
        setConfirming(false)
        onClose()
      }}
    />
  )
  if (mobile) {
    return (
      <Drawer
        open={open}
        onOpenChange={(o) => !o && close()}
        dismissible={!dirty}
        repositionInputs={false}
      >
        <DrawerContent
          className="ac-drawer"
          onPointerDownOutside={(e) => {
            if (dirty) {
              e.preventDefault()
              setConfirming(true)
            }
          }}
        >
          {body}
        </DrawerContent>
        {confirm}
      </Drawer>
    )
  }
  return (
    <Sheet open={open} onOpenChange={(o) => !o && close()}>
      <SheetContent side="right" className="w-full gap-0 sm:max-w-xl">
        {body}
      </SheetContent>
      {confirm}
    </Sheet>
  )
}

function EditorBody({
  node,
  state,
  canEdit,
  onDirty,
  onSaved,
  mobile,
}: {
  node: AssistantNodeId
  state: AssistantState
  canEdit: boolean
  onDirty: (dirty: boolean) => void
  onSaved: () => void
  mobile: boolean
}) {
  const meta = ASSISTANT_NODE_META[node]
  const Icon = NODE_ICONS[node]
  const tone = GROUP_TONE[meta.group]
  const qc = useQueryClient()
  const form = useNodeForm(node, state.draft)
  const save = useSaveNode()
  const [conflict, setConflict] = useState(false)
  const revision = useRef(state.draftRevision)

  useEffect(() => onDirty(form.dirty), [form.dirty, onDirty])
  // El borrador cambió (otra persona publicó, o se recargó): si no hay cambios propios, se
  // muestran los valores nuevos.
  const { reset, dirty } = form
  useEffect(() => {
    if (revision.current === state.draftRevision) return
    revision.current = state.draftRevision
    if (!dirty) reset(state.draft.nodes[node] as Record<string, unknown>)
  }, [state.draftRevision, state.draft, node, dirty, reset])

  const schedulingOff = node === 'reminders' && !state.draft.nodes.scheduling.enabled
  const enabled = form.values.enabled !== false

  const submit = (expectedRevision: number) => {
    form.markSubmitted()
    const parsed = form.parsed
    if (!parsed) return
    const initial = state.draft.nodes[node] as Record<string, unknown>
    const values = Object.fromEntries(
      Object.entries(parsed).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(initial[k])),
    )
    if (Object.keys(values).length === 0) return onSaved()
    save.mutate(
      { node, expectedRevision, values },
      {
        onSuccess: () => {
          setConflict(false)
          toast.success(`${meta.title}: guardado en el borrador`, {
            description: 'Se aplica a los clientes cuando publiques.',
          })
          onSaved()
        },
        onError: (error) => {
          if (isDraftConflict(error)) return setConflict(true)
          if (!form.applyServerError(error)) {
            toast.error(error instanceof Error ? error.message : 'No se pudo guardar')
          }
        },
      },
    )
  }

  const reload = async () => {
    const fresh = await qc.fetchQuery({ ...assistantStateQuery, staleTime: 0 })
    revision.current = fresh.draftRevision
    form.reset(fresh.draft.nodes[node] as Record<string, unknown>)
    setConflict(false)
  }
  const saveMineAnyway = async () => {
    const fresh = await qc.fetchQuery({ ...assistantStateQuery, staleTime: 0 })
    revision.current = fresh.draftRevision
    qc.setQueryData(queryKeys.assistantConfig.state(), fresh)
    submit(fresh.draftRevision)
  }

  const Header = mobile ? DrawerHeader : SheetHeader
  const Title = mobile ? DrawerTitle : SheetTitle
  const Description = mobile ? DrawerDescription : SheetDescription
  const Footer = mobile ? DrawerFooter : SheetFooter

  return (
    <form
      noValidate
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault()
        submit(state.draftRevision)
      }}
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
          e.preventDefault()
          submit(state.draftRevision)
        }
      }}
    >
      <Header className="gap-3 border-b">
        <div className="flex items-start gap-3">
          <span
            aria-hidden="true"
            className={cn('grid size-11 shrink-0 place-items-center rounded-2xl', tone.tile)}
          >
            <Icon className="size-5" />
          </span>
          <div className="grid min-w-0 gap-0.5">
            <Title className="leading-tight">{meta.title}</Title>
            <Description>{meta.description}</Description>
          </div>
        </div>
        <div
          className={cn(
            'flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 transition-colors duration-300',
            enabled ? 'border-success/30 bg-success/6' : 'bg-muted/40',
          )}
        >
          <div className="grid gap-0.5">
            <label htmlFor="node-enabled" className="font-medium text-sm">
              {enabled ? 'Paso activo' : 'Paso apagado'}
            </label>
            <span className="text-muted-foreground text-xs">
              {meta.required
                ? 'Obligatorio: el Empleado IA siempre lo usa.'
                : schedulingOff
                  ? 'Se apaga solo mientras Agendamiento esté apagado.'
                  : enabled
                    ? 'El Empleado IA lo tiene en cuenta en cada conversación.'
                    : node === 'scheduling'
                      ? 'Toma la hora que pide el cliente y la pasa a un asesor.'
                      : 'El Empleado IA no usa este paso.'}
            </span>
          </div>
          {meta.required ? (
            <span className="flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 font-medium text-muted-foreground text-xs">
              <Lock className="size-3" aria-hidden="true" /> Fijo
            </span>
          ) : (
            <Switch
              id="node-enabled"
              checked={enabled && !schedulingOff}
              disabled={!canEdit || schedulingOff}
              onCheckedChange={(v) => form.setField('enabled', v)}
            />
          )}
        </div>
      </Header>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
        {conflict && (
          <div
            role="alert"
            className="mb-5 grid gap-3 rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm"
          >
            <p className="flex items-start gap-2 font-medium">
              <TriangleAlert
                className="mt-0.5 size-4 shrink-0 text-warning-foreground dark:text-warning"
                aria-hidden="true"
              />
              Otra persona guardó cambios en el Empleado IA mientras editabas.
            </p>
            <p className="text-muted-foreground text-xs">
              Recarga para ver lo que guardó (se pierden tus cambios de este paso) o guarda lo tuyo
              encima de su versión.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" onClick={() => void reload()}>
                Recargar
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                loading={save.isPending}
                onClick={() => void saveMineAnyway()}
              >
                Guardar lo mío encima
              </Button>
            </div>
          </div>
        )}
        <fieldset
          disabled={!canEdit}
          className={cn('grid min-w-0 gap-6 transition-opacity', !enabled && 'opacity-70')}
        >
          <NodeFields node={node} form={form} disabled={!canEdit} />
        </fieldset>
        {form.generalError && (
          <p role="alert" className="mt-4 font-medium text-destructive text-sm">
            {form.generalError}
          </p>
        )}
        <Guarantees node={node} className="mt-6" />
      </div>

      {canEdit && (
        <Footer className="flex-row flex-wrap items-center justify-between gap-2 border-t bg-popover/95">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => form.setValues({ ...nodeDefaults(node), enabled: form.values.enabled })}
          >
            <RotateCcw />
            Valores por defecto
          </Button>
          <div className="flex items-center gap-2">
            {form.dirty && (
              <span className="hidden text-muted-foreground text-xs sm:inline" aria-live="polite">
                {form.changedFields.length === 1
                  ? '1 cambio'
                  : `${form.changedFields.length} cambios`}
              </span>
            )}
            <Button type="submit" loading={save.isPending} disabled={!form.dirty}>
              Guardar en el borrador
            </Button>
          </div>
        </Footer>
      )}
    </form>
  )
}
