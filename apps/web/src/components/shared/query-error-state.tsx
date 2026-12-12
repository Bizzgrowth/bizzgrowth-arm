import { CloudOff, RefreshCw, ShieldAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { isApiError } from '@/lib/api-client'

/** Estado de error de una consulta con botón de reintento y mensaje en español. */
export function QueryErrorState({
  error,
  onRetry,
  title,
  description,
  className,
  titleAs,
}: {
  error: unknown
  onRetry?: () => void
  title?: string
  /** Texto fijo en lugar del mensaje del error (páginas públicas: nada técnico a la vista). */
  description?: string
  className?: string
  /** Nivel del título (ver `EmptyState`). */
  titleAs?: 'h2' | 'h3' | 'h4'
}) {
  const forbidden = isApiError(error) && error.isForbidden
  const network = isApiError(error) && error.isNetworkError
  const message =
    error instanceof Error ? error.message : 'Ocurrió un error inesperado al cargar los datos'
  return (
    <EmptyState
      icon={forbidden ? ShieldAlert : CloudOff}
      title={
        title ??
        (forbidden
          ? 'No tienes acceso a esta información'
          : network
            ? 'Sin conexión con el servidor'
            : 'No pudimos cargar la información')
      }
      description={description ?? message}
      className={className}
      titleAs={titleAs}
      actions={
        onRetry && !forbidden ? (
          <Button variant="outline" onClick={onRetry}>
            <RefreshCw />
            Reintentar
          </Button>
        ) : undefined
      }
    />
  )
}
