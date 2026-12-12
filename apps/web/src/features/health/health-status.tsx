import { healthSchema } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api-client'
import { queryKeys } from '@/lib/query-keys'

export function HealthStatus() {
  const { data, isPending, isError } = useQuery({
    queryKey: queryKeys.health,
    queryFn: () => api.get('/health', { schema: healthSchema }),
    refetchInterval: 15_000,
  })

  if (isPending) return <p role="status">Comprobando la API…</p>
  if (isError) {
    return (
      <p role="status" className="text-destructive">
        API no disponible
      </p>
    )
  }
  const ok = data.status === 'ok'
  return (
    <p role="status" className={ok ? 'text-success' : 'text-warning-foreground'}>
      API {ok ? 'operativa' : 'degradada'} · base de datos{' '}
      {data.checks.db === 'ok' ? 'conectada' : 'sin conexión'}
      {data.version ? ` · v${data.version}` : ''}
    </p>
  )
}
