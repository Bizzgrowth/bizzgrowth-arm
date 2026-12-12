import type { AssistantState, AssistantVersionSummary } from '@inmobiliaria/contracts'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { ResponsiveDialog } from '@/components/shared/responsive-dialog'
import { Button } from '@/components/ui/button'
import { queryKeys } from '@/lib/query-keys'
import { toast } from '@/lib/toast'
import { isDraftConflict, useRestoreVersion } from '../api'
import { NoteField, noteError } from './note-field'

/**
 * Volver a una versión: «publicar» crea la versión N+1 copia de la elegida (el historial nunca se
 * reescribe) y se aplica en el siguiente mensaje; «llevar al borrador» solo la copia al borrador
 * para revisarla o ajustarla antes de publicar.
 */
export function RestoreDialog({
  mode,
  version,
  state,
  onClose,
}: {
  mode: 'draft' | 'publish' | null
  version: AssistantVersionSummary
  state: AssistantState
  onClose: () => void
}) {
  const qc = useQueryClient()
  const restore = useRestoreVersion()
  const [note, setNote] = useState('')
  const [tried, setTried] = useState(false)
  useEffect(() => {
    if (mode) {
      setNote(`Volver a la versión ${version.number}`)
      setTried(false)
    }
  }, [mode, version.number])
  const pending = state.changedNodes.length
  const error = mode === 'publish' && tried ? noteError(note) : undefined

  const confirm = () => {
    setTried(true)
    if (mode === 'publish' && noteError(note)) return
    restore.mutate(
      {
        id: version.id,
        expectedRevision: state.draftRevision,
        mode: mode ?? 'draft',
        ...(mode === 'publish' ? { note: note.trim() } : {}),
      },
      {
        onSuccess: (s) => {
          toast.success(
            mode === 'publish'
              ? `Versión ${s.published?.number} publicada (copia de la ${version.number})`
              : `La versión ${version.number} está en el borrador`,
            {
              description:
                mode === 'publish'
                  ? 'El Empleado IA la usa desde el siguiente mensaje.'
                  : 'Revísala en el Flujo y publícala cuando quieras.',
            },
          )
          onClose()
        },
        onError: (e) => {
          if (isDraftConflict(e)) {
            void qc.invalidateQueries({ queryKey: queryKeys.assistantConfig.state() })
            toast.error('Otra persona cambió el Empleado IA', {
              description: 'Recargamos lo último: revisa y vuelve a intentarlo.',
            })
            onClose()
          } else toast.error(e instanceof Error ? e.message : 'No se pudo restaurar')
        },
      },
    )
  }

  return (
    <ResponsiveDialog
      open={mode !== null}
      onOpenChange={(o) => !o && onClose()}
      title={
        mode === 'publish'
          ? `Volver a la versión ${version.number}`
          : `Llevar la versión ${version.number} al borrador`
      }
      description={
        mode === 'publish'
          ? 'Se publica una versión nueva idéntica a esta. El Empleado IA la usa desde el siguiente mensaje, sin desplegar nada.'
          : 'El borrador pasa a ser igual a esta versión. Nada cambia para los clientes hasta que publiques.'
      }
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={restore.isPending}>
            Cancelar
          </Button>
          <Button onClick={confirm} loading={restore.isPending}>
            {mode === 'publish' ? 'Publicar esta versión' : 'Llevar al borrador'}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        {pending > 0 && (
          <p className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2.5 text-sm">
            Tienes {pending === 1 ? '1 paso' : `${pending} pasos`} con cambios sin publicar en el
            borrador: se reemplazarán.
          </p>
        )}
        {mode === 'publish' && <NoteField value={note} onChange={setNote} error={error} />}
      </div>
    </ResponsiveDialog>
  )
}
