import { AI_PROVIDER_LABELS, type AiProvider, type AiSpend } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, Coins, LifeBuoy, MessagesSquare, Sigma } from 'lucide-react'
import { m } from 'motion/react'
import { useEffect, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { StatCard } from '@/components/ui/stat-card'
import { cn } from '@/lib/utils'
import { staggerContainer } from '@/motion/presets'
import { aiSpendQuery } from './api'
import { formatCount, formatTokens, formatUsd, PROVIDER_DOT, spendText } from './format'
import { bucketOf, type Period } from './period'
import { PeriodPicker } from './period-picker'
import { SpendChart } from './spend-chart'

const ALL = 'all'
/** `propio` = la transcripción del servidor (sin costo), no es un proveedor de la cadena. */
const providerName = (p: string) =>
  p === 'propio'
    ? 'Propio (servidor, gratis)'
    : (AI_PROVIDER_LABELS[p as AiProvider] ?? (p || 'Sin proveedor'))

function Breakdown({ data }: { data: AiSpend }) {
  const top = Math.max(...data.byProvider.map((p) => p.costUsd), 0)
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <section className="grid content-start gap-3" aria-label="Por proveedor">
        <h3 className="font-medium text-sm">Por proveedor</h3>
        {data.byProvider.length === 0 && (
          <p className="text-muted-foreground text-sm">Sin consumo</p>
        )}
        {data.byProvider.map((p) => (
          <div key={p.provider} className="grid gap-1">
            <div className="flex items-center justify-between gap-2 text-sm">
              <span className="flex items-center gap-2">
                <span
                  className={cn(
                    'size-2 rounded-full bg-muted-foreground',
                    PROVIDER_DOT[p.provider as AiProvider],
                  )}
                />
                {providerName(p.provider)}
              </span>
              <span className="tabular-nums">{spendText(p, null).main}</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-primary/70"
                style={{ width: `${top > 0 ? (p.costUsd / top) * 100 : 0}%` }}
              />
            </div>
            <p className="text-muted-foreground text-xs tabular-nums">
              {formatTokens(p.tokensIn + p.tokensOut)} tokens · {formatCount(p.turns)} turnos
            </p>
          </div>
        ))}
      </section>
      <section className="grid content-start gap-2" aria-label="Por modelo">
        <h3 className="font-medium text-sm">Por modelo</h3>
        {data.byModel.length === 0 && <p className="text-muted-foreground text-sm">Sin consumo</p>}
        <ul className="divide-y rounded-xl border">
          {data.byModel.map((x) => (
            <li
              key={`${x.provider}/${x.model}`}
              className="flex items-center justify-between gap-3 px-3 py-2.5"
            >
              <div className="grid min-w-0">
                <span className="truncate font-medium text-sm">{x.model || 'Sin modelo'}</span>
                <span className="text-muted-foreground text-xs tabular-nums">
                  {providerName(x.provider)} · entrada {formatTokens(x.tokensIn)} · salida{' '}
                  {formatTokens(x.tokensOut)}
                </span>
              </div>
              {x.priced ? (
                <span className="shrink-0 text-sm tabular-nums">{formatUsd(x.costUsd)}</span>
              ) : (
                <Badge variant="warning">Sin precio</Badge>
              )}
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}

/** Gasto y consumo de la IA de toda la plataforma: período, filtros, totales, gráfica y desglose. */
export function SpendPanel({
  period,
  onPeriod,
}: {
  period: Period
  onPeriod: (p: Period) => void
}) {
  const [provider, setProvider] = useState<string>(ALL)
  const [tenant, setTenant] = useState<string>(ALL)
  const [tenants, setTenants] = useState<{ id: string; name: string }[]>([])
  const q = useQuery(
    aiSpendQuery({
      from: period.from,
      to: period.to,
      bucket: bucketOf(period),
      ...(provider !== ALL ? { provider: provider as AiProvider } : {}),
      ...(tenant !== ALL ? { tenantId: tenant } : {}),
    }),
  )
  const data = q.data
  // Las inmobiliarias con consumo quedan como opciones del filtro (no se pierden al filtrar).
  useEffect(() => {
    if (!data || tenant !== ALL) return
    setTenants((prev) => {
      const fresh = data.byTenant
        .filter((x) => !prev.some((p) => p.id === x.tenantId))
        .map((x) => ({ id: x.tenantId, name: x.tenantName }))
      return fresh.length ? [...prev, ...fresh] : prev
    })
  }, [data, tenant])
  const t = data?.totals
  return (
    <Card className="gap-5 p-5">
      <div className="grid gap-1">
        <h2 className="font-display font-semibold text-lg">Gasto y consumo</h2>
        <p className="text-muted-foreground text-sm">
          Costo estimado con los precios de cada modelo, en dólares. Los días son los de cada
          inmobiliaria.
        </p>
      </div>
      <PeriodPicker value={period} onChange={onPeriod} />
      <div className="grid gap-2 sm:grid-cols-2">
        <Select value={provider} onValueChange={setProvider}>
          <SelectTrigger aria-label="Proveedor">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Todos los proveedores</SelectItem>
            {Object.entries(AI_PROVIDER_LABELS).map(([id, label]) => (
              <SelectItem key={id} value={id}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={tenant} onValueChange={setTenant}>
          <SelectTrigger aria-label="Inmobiliaria">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Todas las inmobiliarias</SelectItem>
            {tenants.map((x) => (
              <SelectItem key={x.id} value={x.id}>
                {x.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {q.isError ? (
        <p className="text-destructive text-sm">No se pudo cargar el gasto: {q.error.message}</p>
      ) : !data || !t ? (
        <Skeleton className="h-80 w-full" />
      ) : (
        <div
          className={cn(
            'grid grid-cols-1 gap-5 transition-opacity',
            q.isPlaceholderData && 'opacity-60',
          )}
        >
          <m.div
            variants={staggerContainer(0.04)}
            initial="hidden"
            animate="visible"
            className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4"
          >
            <StatCard
              label="Costo estimado"
              value={formatUsd(t.costUsd)}
              icon={Coins}
              hint={
                t.unpricedTokens > 0
                  ? `${formatTokens(t.unpricedTokens)} tokens sin precio`
                  : undefined
              }
            />
            <StatCard
              label="Tokens"
              value={formatTokens(t.tokensIn + t.tokensOut)}
              icon={Sigma}
              tone="info"
              hint={`Entrada ${formatTokens(t.tokensIn)} · salida ${formatTokens(t.tokensOut)}`}
            />
            <StatCard
              label="Turnos"
              value={formatCount(t.turns)}
              icon={MessagesSquare}
              tone="success"
              hint={`En caché ${formatTokens(t.tokensCached)} tokens`}
            />
            <StatCard
              label="Con respaldo"
              value={formatCount(t.backupTurns)}
              icon={LifeBuoy}
              tone="warning"
              hint={
                t.failedTurns > 0
                  ? `${formatCount(t.failedTurns)} sin responder`
                  : 'Ninguno sin responder'
              }
            />
          </m.div>
          {t.unpricedTokens > 0 && (
            <p className="flex items-center gap-2 text-sm text-warning-foreground dark:text-warning">
              <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
              Hay modelos sin precio: el costo real es mayor. Ponles precio desde su proveedor.
            </p>
          )}
          <SpendChart data={data} />
          <Breakdown data={data} />
        </div>
      )}
    </Card>
  )
}
