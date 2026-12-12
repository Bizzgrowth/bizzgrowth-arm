import {
  INFRA_ALERT_LIMITS,
  type InfraAlertsView,
  type InfraThresholds,
} from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { type FormEvent, useEffect, useId, useState } from 'react'
import { formatRelative } from '@/components/shared/formatters'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { toast } from '@/lib/toast'
import { tenantListQuery } from '../api'
import { infraAlertsQuery, useSaveInfraSettings, useTestInfraAlert } from './infra-api'

const FIELDS: { key: keyof InfraThresholds; label: string; unit: string; help: string }[] = [
  {
    key: 'diskPercent',
    label: 'Disco lleno',
    unit: '%',
    help: 'Avisa cuando el disco pasa de este porcentaje.',
  },
  {
    key: 'memoryPercent',
    label: 'Memoria usada',
    unit: '%',
    help: 'Avisa cuando la memoria pasa de este porcentaje.',
  },
  {
    key: 'certDays',
    label: 'Certificado por vencer',
    unit: 'días',
    help: 'Avisa cuando faltan estos días o menos.',
  },
  {
    key: 'backupHours',
    label: 'Respaldo atrasado',
    unit: 'horas',
    help: 'Avisa si el último respaldo bueno (base y copia externa) es más viejo.',
  },
  {
    key: 'repeatMinutes',
    label: 'Recordar cada',
    unit: 'min',
    help: 'Mientras siga fallando, recuerda cada este tiempo.',
  },
]

const AUTO = 'auto'

/**
 * «Avisos del servidor» de la PLATAFORMA: servicio caído, disco o memoria llenos, respaldo
 * atrasado, certificado por vencer y WhatsApp sin recepción llegan a los destinos de arriba
 * marcados con «Servidor». Los umbrales, la línea de WhatsApp que envía y el encendido se editan
 * aquí y aplican en el siguiente reporte de la vigilancia (cada 10 minutos).
 */
export function InfraAlertsSection() {
  const q = useQuery(infraAlertsQuery)
  const tenants = useQuery(tenantListQuery({ page: 1 }))
  const save = useSaveInfraSettings()
  const test = useTestInfraAlert()
  const base = useId()
  const [values, setValues] = useState<Record<keyof InfraThresholds, string>>({
    diskPercent: '',
    memoryPercent: '',
    certDays: '',
    backupHours: '',
    repeatMinutes: '',
  })
  useEffect(() => {
    if (q.data) {
      setValues(
        Object.fromEntries(
          Object.entries(q.data.thresholds).map(([k, v]) => [k, String(v)]),
        ) as Record<keyof InfraThresholds, string>,
      )
    }
  }, [q.data])

  if (q.isPending) return <Skeleton className="h-72 w-full rounded-xl" />
  if (q.isError) return <p className="text-destructive text-sm">{q.error.message}</p>
  const view = q.data
  const parsed = FIELDS.map((f) => {
    const n = Number(values[f.key])
    const lim = INFRA_ALERT_LIMITS[f.key]
    return { ...f, n, invalid: !Number.isInteger(n) || n < lim.min || n > lim.max, lim }
  })
  const invalid = parsed.some((f) => f.invalid)
  const changed = parsed.some((f) => f.n !== view.thresholds[f.key])
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (invalid) return
    save.mutate(Object.fromEntries(parsed.map((f) => [f.key, f.n])) as InfraThresholds)
  }
  const runTest = () =>
    test.mutate(undefined, {
      onSuccess: (r) =>
        r.targets === 0
          ? toast.error('Ningún destino tiene marcado «Servidor»')
          : r.sent > 0
            ? toast.success(`Prueba enviada a ${r.sent} de ${r.targets} destinos`)
            : toast.error('No se pudo enviar la prueba (¿hay una línea de WhatsApp conectada?)'),
      onError: (err) => toast.error(err.message),
    })

  return (
    <Card className="gap-5 p-5">
      <div className="grid gap-1">
        <h2 className="font-display font-semibold text-lg">Avisos del servidor</h2>
        <p className="text-muted-foreground text-sm">
          Si un servicio se cae, el disco o la memoria se llenan, el respaldo se atrasa, el
          certificado está por vencer o una línea de WhatsApp deja de recibir, llega una nota al
          celular, al grupo o al correo de los destinos de arriba que tengan marcado «Servidor»: un
          aviso al fallar, recordatorios mientras siga y otro cuando se recupere.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="flex items-center gap-2.5">
          <Switch
            id={`${base}-enabled`}
            checked={view.enabled}
            disabled={save.isPending}
            onCheckedChange={(enabled) => save.mutate({ enabled })}
          />
          <Label htmlFor={`${base}-enabled`}>
            {view.enabled ? 'Avisos encendidos' : 'Avisos apagados'}
          </Label>
        </div>
        <ReportStatus view={view} />
      </div>

      {view.targets === 0 && (
        <p className="rounded-xl bg-muted/60 px-3 py-2.5 text-sm">
          Ningún destino recibe todavía estos avisos: en la lista de arriba, agrega uno (o edítalo)
          y marca «Servidor».
        </p>
      )}

      <OpenAlerts view={view} />

      <form onSubmit={submit} noValidate className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {parsed.map((f) => (
            <FormField
              key={f.key}
              label={`${f.label} (${f.unit})`}
              error={values[f.key] && f.invalid ? `Entre ${f.lim.min} y ${f.lim.max}` : undefined}
              description={`${f.help} Por defecto: ${view.defaults[f.key]}.`}
            >
              <Input
                inputMode="numeric"
                value={values[f.key]}
                onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
              />
            </FormField>
          ))}
        </div>
        <div className="grid gap-4 md:grid-cols-2 md:items-start">
          <FormField
            label="Línea de WhatsApp que envía los avisos"
            description="El celular y el grupo reciben por la línea conectada de esta inmobiliaria."
          >
            <Select
              value={view.viaTenantId ?? AUTO}
              onValueChange={(v) => save.mutate({ viaTenantId: v === AUTO ? null : v })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={AUTO}>La primera que tenga línea conectada</SelectItem>
                {(tenants.data?.items ?? []).map((t) => (
                  <SelectItem key={t.id} value={t.id}>
                    {t.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={invalid || !changed} loading={save.isPending}>
            Guardar umbrales
          </Button>
          <Button type="button" variant="outline" onClick={runTest} loading={test.isPending}>
            Enviar aviso de prueba
          </Button>
        </div>
      </form>
    </Card>
  )
}

function ReportStatus({ view }: { view: InfraAlertsView }) {
  if (!view.lastReportAt) {
    return (
      <Badge variant="warning" className="h-auto max-w-full shrink whitespace-normal">
        Sin reportes todavía: activa scripts/vigilar.sh en el servidor
      </Badge>
    )
  }
  const stale = Date.now() - new Date(view.lastReportAt).getTime() > 45 * 60_000
  return (
    <Badge
      variant={stale ? 'destructive' : 'success'}
      className="h-auto max-w-full shrink whitespace-normal"
    >
      {`Última revisión ${formatRelative(view.lastReportAt)}${view.lastReportHost ? ` · ${view.lastReportHost}` : ''}`}
    </Badge>
  )
}

function OpenAlerts({ view }: { view: InfraAlertsView }) {
  if (view.open.length === 0) {
    return <p className="text-muted-foreground text-sm">Ahora mismo no hay problemas abiertos.</p>
  }
  return (
    <ul className="divide-y rounded-xl border">
      {view.open.map((a) => (
        <li key={a.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
          <Badge variant={a.level === 'critical' ? 'destructive' : 'warning'}>
            {a.level === 'critical' ? 'Crítico' : 'Atención'}
          </Badge>
          <span className="min-w-0 flex-1 text-pretty text-sm">{a.summary}</span>
          <span className="text-muted-foreground text-xs">{`desde ${formatRelative(a.openedAt)}`}</span>
        </li>
      ))}
    </ul>
  )
}
