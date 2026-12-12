import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ArrowLeft, SearchX } from 'lucide-react'
import { QueryErrorState } from '@/components/shared/query-error-state'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { isApiError } from '@/lib/api-client'
import { escalationDetailQueryOptions } from '../api'
import { useEscalationsRealtime } from '../use-escalations-realtime'
import { DetailView } from './detail-view'
import { DetailSkeleton } from './parts'

export function EscalationDetailPage({ id }: { id: string }) {
  const q = useQuery(escalationDetailQueryOptions(id))
  useEscalationsRealtime()

  if (q.isPending) return <DetailSkeleton />
  if (q.isError) {
    if (isApiError(q.error) && (q.error.isNotFound || q.error.status === 400)) {
      return (
        <EmptyState
          icon={SearchX}
          title="Escalación no encontrada"
          description="Puede que se haya eliminado o que el enlace no sea correcto."
          actions={
            <Button asChild variant="outline">
              <Link to="/escalations">
                <ArrowLeft />
                Volver a escalaciones
              </Link>
            </Button>
          }
        />
      )
    }
    return <QueryErrorState error={q.error} onRetry={() => void q.refetch()} />
  }
  return <DetailView escalation={q.data} />
}
