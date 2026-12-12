import { useQueryClient } from '@tanstack/react-query'
import { useSession } from '@/features/auth/session'
import { useEventBus } from '@/lib/event-bus'
import { queryKeys } from '@/lib/query-keys'
import { toast } from '@/lib/toast'
import { assistantStateQuery } from './api'

/**
 * Tiempo real (`assistant.published`, solo admins): otra persona publicó o restauró una versión.
 * Se recarga el estado (el borrador y la publicada) y el historial; si no fue uno mismo, se avisa
 * quién fue. Un nodo abierto con cambios propios no se pisa: al guardar verá el conflicto (409).
 */
export function usePublishedEvents() {
  const qc = useQueryClient()
  const me = useSession()?.user.id
  useEventBus({
    events: ['assistant.published'],
    onEvent: async () => {
      const fresh = await qc.fetchQuery({ ...assistantStateQuery, staleTime: 0 })
      void qc.invalidateQueries({ queryKey: [...queryKeys.assistantConfig.all, 'versions'] })
      const author = fresh.published?.createdBy
      if (author && author.id !== me) {
        toast.info(`${author.fullName} publicó la versión ${fresh.published?.number}`, {
          description: 'Ya ves lo último. El Empleado IA la usa desde el siguiente mensaje.',
        })
      }
    },
  })
}
