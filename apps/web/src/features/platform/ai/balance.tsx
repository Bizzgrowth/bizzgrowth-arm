import type { AiProvider } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { Info, RefreshCw, Wallet } from 'lucide-react'
import { formatRelative } from '@/components/shared/formatters'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { aiBalanceQuery } from './api'

const money = (currency: string, n: number) => {
  try {
    return new Intl.NumberFormat('es-CO', { style: 'currency', currency }).format(n)
  } catch {
    return `${n.toFixed(2)} ${currency}`
  }
}

/**
 * Saldo EN VIVO del proveedor: se consulta al abrir la página y se refresca solo cada minuto
 * mientras está abierta (y con el botón). Solo DeepSeek lo expone con una clave normal; para el
 * resto se explica dónde verlo, sin inventar cifras.
 */
export function Balance({ provider, enabled }: { provider: AiProvider; enabled: boolean }) {
  const q = useQuery(aiBalanceQuery(provider, enabled))
  const refresh = (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label="Actualizar saldo"
      onClick={() => void q.refetch()}
      disabled={q.isFetching}
    >
      <RefreshCw className={cn('size-4', q.isFetching && 'animate-spin')} aria-hidden="true" />
    </Button>
  )
  if (q.isPending) return <Skeleton className="h-14 w-full rounded-xl" />
  if (q.isError) {
    return (
      <div className="flex items-start justify-between gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-sm">
        <p className="text-destructive">No se pudo consultar el saldo: {q.error.message}</p>
        {refresh}
      </div>
    )
  }
  const b = q.data
  if (!b.supported) {
    return (
      <div className="flex gap-2.5 rounded-xl bg-muted/60 px-3 py-2.5 text-sm">
        <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="grid gap-0.5">
          <p className="font-medium">{b.reason}</p>
          {b.alternative && <p className="text-muted-foreground text-xs">{b.alternative}</p>}
        </div>
      </div>
    )
  }
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl bg-muted/60 px-3 py-2.5">
      <div className="flex min-w-0 items-center gap-2.5">
        <Wallet className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="grid min-w-0" aria-live="polite">
          <span className="font-display font-semibold text-lg tabular-nums leading-tight">
            {b.balances.length
              ? b.balances.map((x) => money(x.currency, x.total)).join(' · ')
              : 'Sin saldo'}
          </span>
          <span className="text-muted-foreground text-xs">
            {b.available ? 'Saldo disponible' : 'Sin saldo suficiente'} · actualizado{' '}
            {formatRelative(b.checkedAt)}
          </span>
        </div>
      </div>
      {refresh}
    </div>
  )
}
