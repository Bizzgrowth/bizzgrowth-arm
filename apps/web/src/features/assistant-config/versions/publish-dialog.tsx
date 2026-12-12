import { type AssistantState, assistantDiff } from '@inmobiliaria/contracts'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Send, TriangleAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import { ResponsiveDialog } from '@/components/shared/responsive-dialog'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { queryKeys } from '@/lib/query-keys'
import { toast } from '@/lib/toast'
import { assistantVersionQuery, isDraftConflict, usePublish } from '../api'
import { DiffList } from './diff-list'
import { NoteField, noteError } from './note-field'

/**
 * Publicar el borrador: muestra qué cambia respecto a la publicada, pide la nota y crea la
 * versión N+1. Se aplica en el SIGUIENTE mensaje de cada cliente, sin desplegar.
 */
export function PublishDialog({
  open,
  onOpenChange,
  state,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  state: AssistantState
}) {
  const qc = useQueryClient()
  const publish = usePublish()
  const [note, setNote] = useState('')
  const [tried, setTried] = useState(false)
  const [conflict, setConflict] = useState(false)
  useEffect(() => {
    if (open) {
      setNote('')
      setTried(false)
      setConflict(false)
    }
  }, [open])
  const publishedId = state.published?.id
  const published = useQuery({
    ...assistantVersionQuery(publishedId ?? '', undefined),
    enabled: open && Boolean(publishedId),
  })
  const diff = published.data ? assistantDiff(published.data.config, state.draft) : null
  const error = tried ? noteError(note) : undefined

  const submit = () => {
    setTried(true)
    if (noteError(note)) return
    publish.mutate(
      { expectedRevision: state.draftRevision, note: note.trim() },
      {
        onSuccess: (s) => {
          toast.success(`Versión ${s.published?.number} publicada`, {
            description: 'El Empleado IA la usa desde el siguiente mensaje de cada cliente.',
          })
          onOpenChange(false)
        },
        onError: (e) => {
          if (isDraftConflict(e)) setConflict(true)
          else toast.error(e instanceof Error ? e.message : 'No se pudo publicar')
        },
      },
    )
  }

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      className="sm:max-w-2xl"
      title="Publicar los cambios"
      description="Se crea una versión nueva. Tus clientes la reciben desde su siguiente mensaje; puedes volver atrás cuando quieras."
      footer={
        <>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={publish.isPending}
          >
            Cancelar
          </Button>
          <Button onClick={submit} loading={publish.isPending} disabled={conflict}>
            <Send />
            Publicar versión {(state.published?.number ?? 0) + 1}
          </Button>
        </>
      }
    >
      <div className="grid ac-publish-body gap-4 overflow-y-auto pr-1">
        {conflict && (
          <div
            role="alert"
            className="grid gap-2 rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm"
          >
            <p className="flex items-start gap-2 font-medium">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              Otra persona guardó o publicó cambios mientras revisabas.
            </p>
            <Button
              size="sm"
              variant="outline"
              className="w-fit"
              onClick={() => {
                void qc.invalidateQueries({ queryKey: queryKeys.assistantConfig.state() })
                setConflict(false)
              }}
            >
              Recargar y revisar de nuevo
            </Button>
          </div>
        )}
        <div className="grid gap-2">
          <h3 className="font-medium text-muted-foreground text-xs uppercase tracking-wider">
            Qué cambia respecto a la versión {state.published?.number ?? '–'}
          </h3>
          {publishedId && !diff ? (
            <Skeleton className="h-24 rounded-xl" />
          ) : (
            <DiffList diff={diff ?? []} empty="El borrador es igual a la versión publicada." />
          )}
        </div>
        <NoteField value={note} onChange={setNote} error={error} />
      </div>
    </ResponsiveDialog>
  )
}
