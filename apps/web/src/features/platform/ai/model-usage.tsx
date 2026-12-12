import type { AiModel, AiProvider } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { Pencil } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { aiFxRateQuery, aiSpendQuery } from './api'
import { formatCount, formatTokens, priceSummary, spendText } from './format'
import type { Period } from './period'
import { periodLabel } from './period'
import { PriceDialog } from './price-dialog'

/** Al elegir un modelo: su precio y su consumo (tokens, turnos y costo) en el período elegido. */
export function ModelUsage({
  provider,
  model,
  period,
  bucket,
}: {
  provider: AiProvider
  model: AiModel
  period: Period
  bucket: 'day' | 'week' | 'month' | 'year'
}) {
  const [editing, setEditing] = useState(false)
  const q = useQuery(
    aiSpendQuery({ from: period.from, to: period.to, bucket, provider, model: model.id }),
  )
  const rate = useQuery(aiFxRateQuery).data?.usdCop
  const price = priceSummary(model.price)
  const t = q.data?.totals
  const stats: [string, string][] = t
    ? [
        ['Entrada', formatTokens(t.tokensIn)],
        ['En caché', formatTokens(t.tokensCached)],
        ['Salida', formatTokens(t.tokensOut)],
        ['Turnos', formatCount(t.turns)],
      ]
    : []
  return (
    <div className="grid gap-3 rounded-xl border px-3 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 text-sm">
          {price ? (
            <span className="text-muted-foreground">{price}</span>
          ) : (
            <span className="font-medium text-warning-foreground dark:text-warning">
              Sin precio, edítalo para calcular el gasto
            </span>
          )}
        </p>
        <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
          <Pencil aria-hidden="true" />
          {price ? 'Editar precio' : 'Poner precio'}
        </Button>
      </div>
      <div className="grid gap-1.5">
        <p className="text-muted-foreground text-xs">Consumo en {periodLabel(period)}</p>
        {q.isPending ? (
          <Skeleton className="h-12 w-full" />
        ) : (
          <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
            <dl className="grid grid-cols-4 gap-x-4 gap-y-1">
              {stats.map(([label, value]) => (
                <div key={label} className="grid">
                  <dt className="text-muted-foreground text-xs">{label}</dt>
                  <dd className="font-medium text-sm tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
            {t && (
              <p className="grid text-right">
                <span className="font-display font-semibold text-lg tabular-nums">
                  {spendText(t, rate).main}
                </span>
                {spendText(t, rate).note && (
                  <span className="text-muted-foreground text-xs">{spendText(t, rate).note}</span>
                )}
              </p>
            )}
          </div>
        )}
      </div>
      <PriceDialog
        open={editing}
        onOpenChange={setEditing}
        provider={provider}
        model={model.id}
        price={model.price}
      />
    </div>
  )
}
