import type { ToolHealth } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { Database, Inbox, type LucideIcon, MessageCircle, Server, Wrench } from 'lucide-react'
import { m } from 'motion/react'
import type { ReactNode } from 'react'
import { AnimatedNumber } from '@/components/shared/animated-number'
import { EmployeeIaIcon } from '@/components/shared/employee-ia-icon'
import { formatDecimal, formatInteger, formatRelative } from '@/components/shared/formatters'
import { QueryErrorState } from '@/components/shared/query-error-state'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { label, WHATSAPP_CHANNEL_STATUS_LABELS } from '@/lib/labels'
import { cn } from '@/lib/utils'
import { ease, staggerContainer, staggerItem } from '@/motion/presets'
import { apiHealthQuery, channelsQuery, toolHealthQuery } from './api'

type Tone = 'ok' | 'warn' | 'down' | 'unknown'

const toneDot: Record<Tone, string> = {
  ok: 'bg-success',
  warn: 'bg-warning',
  down: 'bg-destructive',
  unknown: 'bg-muted-foreground/50',
}
const toneText: Record<Tone, string> = {
  ok: 'text-success',
  warn: 'text-warning-foreground dark:text-warning',
  down: 'text-destructive',
  unknown: 'text-muted-foreground',
}

export function formatUptime(seconds: number): string {
  const d = Math.floor(seconds / 86_400)
  const h = Math.floor((seconds % 86_400) / 3600)
  const min = Math.floor((seconds % 3600) / 60)
  if (d > 0) return `${d} d ${h} h`
  if (h > 0) return `${h} h ${min} min`
  return `${min} min`
}

function HealthCard({
  icon: Icon,
  title,
  tone,
  status,
  detail,
  loading,
}: {
  icon: LucideIcon
  title: string
  tone: Tone
  status: ReactNode
  detail?: ReactNode
  loading?: boolean
}) {
  return (
    <m.div
      variants={staggerItem}
      className="grid gap-3 rounded-2xl border bg-card p-5 shadow-sm"
      aria-busy={loading || undefined}
    >
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-2 font-medium text-muted-foreground text-sm">
          <Icon className="size-4" aria-hidden="true" />
          {title}
        </span>
        <span className="relative flex size-2.5" aria-hidden="true">
          {tone === 'ok' && (
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-success/60 motion-reduce:animate-none" />
          )}
          <span className={cn('relative inline-flex size-2.5 rounded-full', toneDot[tone])} />
        </span>
      </div>
      {loading ? (
        <>
          <Skeleton className="h-7 w-28" />
          <Skeleton className="h-3.5 w-36" />
        </>
      ) : (
        <>
          <p className={cn('font-display font-semibold text-xl', toneText[tone])}>{status}</p>
          {detail && <p className="text-muted-foreground text-xs">{detail}</p>}
        </>
      )}
    </m.div>
  )
}

function ToolsTable({ tools }: { tools: ToolHealth['tools'] }) {
  if (tools.length === 0) {
    return (
      <EmptyState
        icon={Wrench}
        title="Sin llamadas a herramientas"
        description="Cuando el agente use herramientas (buscar propiedades, agendar citas…) verás aquí su salud."
        className="py-8"
      />
    )
  }
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Herramienta</TableHead>
          <TableHead className="text-right">Llamadas</TableHead>
          <TableHead className="w-48">Tasa de éxito</TableHead>
          <TableHead className="text-right">Prom. ms</TableHead>
          <TableHead>Último error</TableHead>
          <TableHead>Última llamada</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {tools.map((t) => {
          const rate = t.totalCalls ? t.successCount / t.totalCalls : 0
          const tone = rate >= 0.95 ? 'bg-success' : rate >= 0.8 ? 'bg-warning' : 'bg-destructive'
          return (
            <TableRow key={t.tool}>
              <TableCell className="font-medium font-mono text-xs">{t.tool}</TableCell>
              <TableCell className="text-right tabular-nums">
                {formatInteger(t.totalCalls)}
              </TableCell>
              <TableCell>
                <div className="flex items-center gap-2">
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                    <m.div
                      className={cn('h-full w-full origin-left rounded-full', tone)}
                      initial={{ scaleX: 0 }}
                      animate={{ scaleX: rate }}
                      transition={{ duration: 0.9, ease: ease.outExpo }}
                    />
                  </div>
                  <span className="w-12 text-right text-xs tabular-nums">
                    {formatDecimal(rate * 100)} %
                  </span>
                </div>
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {t.avgDurationMs === null ? '—' : formatInteger(t.avgDurationMs)}
              </TableCell>
              <TableCell className="max-w-64">
                {t.lastError ? (
                  <span className="block truncate text-destructive text-xs" title={t.lastError}>
                    {t.lastError}
                  </span>
                ) : (
                  <span className="text-muted-foreground text-xs">—</span>
                )}
              </TableCell>
              <TableCell className="text-muted-foreground text-xs">
                {t.lastCalledAt ? formatRelative(t.lastCalledAt) : '—'}
              </TableCell>
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )
}

/** Tarjetas de salud (API, BD, IA, WhatsApp, cola) + tabla de herramientas del agente. */
export function HealthPanel({ autoRefresh }: { autoRefresh: boolean }) {
  const tool = useQuery(toolHealthQuery(autoRefresh))
  const health = useQuery(apiHealthQuery(autoRefresh))
  const channels = useQuery(channelsQuery(autoRefresh))

  const apiTone: Tone = tool.isError
    ? 'down'
    : !tool.data
      ? 'unknown'
      : tool.data.status === 'ok'
        ? 'ok'
        : tool.data.status === 'degraded'
          ? 'warn'
          : 'down'
  const dbTone: Tone = health.isError
    ? 'down'
    : !health.data
      ? 'unknown'
      : health.data.checks.db === 'ok'
        ? 'ok'
        : 'down'
  const ai = tool.data?.ai
  const aiTone: Tone = !ai ? 'unknown' : !ai.configured ? 'warn' : ai.reachable ? 'ok' : 'down'
  const chs = channels.data ?? []
  const connected = chs.filter((c) => c.status === 'connected').length
  const waTone: Tone = channels.isError
    ? 'unknown'
    : chs.length === 0
      ? 'warn'
      : chs.some((c) => c.status === 'error')
        ? 'down'
        : connected > 0
          ? 'ok'
          : 'warn'
  const pending = tool.data?.pendingCount ?? 0

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <m.div
        variants={staggerContainer(0.06)}
        initial="hidden"
        animate="visible"
        className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2 xl:grid-cols-5"
      >
        <HealthCard
          icon={Server}
          title="API"
          tone={apiTone}
          loading={tool.isPending}
          status={
            apiTone === 'ok'
              ? 'Operativa'
              : apiTone === 'warn'
                ? 'Degradada'
                : apiTone === 'down'
                  ? 'Sin respuesta'
                  : '—'
          }
          detail={tool.data ? `Activa hace ${formatUptime(tool.data.uptimeSeconds)}` : undefined}
        />
        <HealthCard
          icon={Database}
          title="Base de datos"
          tone={dbTone}
          loading={health.isPending}
          status={dbTone === 'ok' ? 'Conectada' : dbTone === 'down' ? 'Sin conexión' : '—'}
          detail={tool.data?.apiVersion ? `API v${tool.data.apiVersion}` : undefined}
        />
        <HealthCard
          icon={EmployeeIaIcon}
          title="Servicio de IA"
          tone={aiTone}
          loading={tool.isPending}
          status={
            !ai ? '—' : !ai.configured ? 'No configurada' : ai.reachable ? 'Disponible' : 'Caída'
          }
          detail={
            ai && !ai.configured ? 'Configura la clave en Integraciones' : 'Agente conversacional'
          }
        />
        <HealthCard
          icon={MessageCircle}
          title="WhatsApp"
          tone={waTone}
          loading={channels.isPending}
          status={
            channels.isError
              ? 'Sin datos'
              : chs.length === 0
                ? 'Sin canales'
                : `${connected} de ${chs.length} conectados`
          }
          detail={
            chs.length > 0
              ? chs.map((c) => `${c.name}: ${channelStatusLabel(c.status)}`).join(' · ')
              : 'Conecta un número en Conectores › Canales'
          }
        />
        <HealthCard
          icon={Inbox}
          title="Cola de reintentos"
          tone={pending === 0 ? 'ok' : pending > 20 ? 'down' : 'warn'}
          loading={tool.isPending}
          status={
            <span className="tabular-nums">
              <AnimatedNumber value={pending} /> pendientes
            </span>
          }
          detail="Mensajes que fallaron y se reintentarán"
        />
      </m.div>

      <Card className="gap-3">
        <CardHeader>
          <CardTitle>Herramientas del agente</CardTitle>
          <CardDescription>Llamadas, tasa de éxito y latencia de cada herramienta.</CardDescription>
        </CardHeader>
        <CardContent className="px-2 sm:px-5">
          {tool.isPending ? (
            <div className="grid gap-2">
              {Array.from({ length: 5 }, (_, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: placeholders estáticos
                <Skeleton key={i} className="h-10" />
              ))}
            </div>
          ) : tool.isError ? (
            <QueryErrorState error={tool.error} onRetry={() => void tool.refetch()} />
          ) : (
            <ToolsTable tools={tool.data.tools} />
          )}
        </CardContent>
      </Card>
    </div>
  )
}

function channelStatusLabel(s: string) {
  return label(WHATSAPP_CHANNEL_STATUS_LABELS, s).toLowerCase()
}
