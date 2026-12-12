import {
  AUTOMATION_LABELS,
  type Automation,
  type AutomationType,
  automationConfigSchemas,
  automationSchema,
} from '@inmobiliaria/contracts'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  BellRing,
  CalendarX2,
  type LucideIcon,
  MessageSquareReply,
  PlayCircle,
  RefreshCcw,
  Siren,
  Snowflake,
  Star,
} from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { useId, useState } from 'react'
import { QueryErrorState } from '@/components/shared/query-error-state'
import type { SectionProps } from '@/components/shared/sectioned-page'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { SettingsSection, TabSkeleton } from '@/features/settings/components/settings-section'
import { issueMessage } from '@/features/settings/form-utils'
import { automationsQuery } from '@/features/settings/queries'
import { api } from '@/lib/api-client'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { staggerContainer, staggerItem } from '@/motion/presets'

type Field =
  | { key: string; label: string; kind: 'boolean' }
  | { key: string; label: string; kind: 'number'; unit: string; min: number; max: number }

const META: Record<AutomationType, { icon: LucideIcon; fields: Field[] }> = {
  reminders: {
    icon: BellRing,
    fields: [
      { key: 'remind_24h', label: 'Recordar 24 horas antes', kind: 'boolean' },
      { key: 'remind_1h', label: 'Recordar 1 hora antes', kind: 'boolean' },
    ],
  },
  retry_queue: {
    icon: RefreshCcw,
    fields: [
      {
        key: 'max_retries',
        label: 'Intentos máximos',
        kind: 'number',
        unit: 'intentos',
        min: 1,
        max: 10,
      },
    ],
  },
  auto_despause: {
    icon: PlayCircle,
    fields: [
      {
        key: 'hours',
        label: 'Reanudar después de',
        kind: 'number',
        unit: 'horas',
        min: 1,
        max: 720,
      },
    ],
  },
  unanswered_escalation: {
    icon: Siren,
    fields: [
      {
        key: 'minutes',
        label: 'Avisar de nuevo tras',
        kind: 'number',
        unit: 'minutos',
        min: 5,
        max: 1440,
      },
    ],
  },
  expire_approvals: {
    icon: CalendarX2,
    fields: [
      {
        key: 'hours',
        label: 'Cancelar después de',
        kind: 'number',
        unit: 'horas',
        min: 1,
        max: 720,
      },
    ],
  },
  followup: {
    icon: MessageSquareReply,
    fields: [
      {
        key: 'first_hours',
        label: 'Primer seguimiento',
        kind: 'number',
        unit: 'horas',
        min: 1,
        max: 720,
      },
      {
        key: 'second_hours',
        label: 'Segundo seguimiento',
        kind: 'number',
        unit: 'horas',
        min: 1,
        max: 720,
      },
    ],
  },
  // Escriben a clientes; apagadas por defecto.
  cold_followup: {
    icon: Snowflake,
    fields: [
      {
        key: 'days',
        label: 'Escribir tras',
        kind: 'number',
        unit: 'días sin respuesta',
        min: 1,
        max: 14,
      },
    ],
  },
  visit_survey: {
    icon: Star,
    fields: [
      {
        key: 'delay_hours',
        label: 'Preguntar tras',
        kind: 'number',
        unit: 'horas de la visita',
        min: 1,
        max: 48,
      },
    ],
  },
}

// Los recordatorios de citas se configuran SOLO en el nodo Recordatorios del asistente.
// `followup` (dos toques, nunca tuvo job) se retiró; lo reemplaza `cold_followup`.
const ORDER: Automation['type'][] = [
  'cold_followup',
  'visit_survey',
  'unanswered_escalation',
  'auto_despause',
  'expire_approvals',
  'retry_queue',
]

const key = automationsQuery.queryKey
type List = { items: Automation[] }

export default function AutomationsTab({ canManage }: SectionProps) {
  const query = useQuery(automationsQuery)
  if (query.isPending) return <TabSkeleton rows={3} />
  if (query.isError) return <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
  const byType = new Map(query.data.items.map((a) => [a.type, a]))

  return (
    <SettingsSection
      title="Tareas automáticas"
      description="Tareas que el sistema hace por ti en segundo plano. Actívalas y ajusta sus tiempos."
      readOnly={!canManage}
    >
      <m.ul
        className="grid gap-4 lg:grid-cols-2"
        variants={staggerContainer(0.05)}
        initial="hidden"
        animate="visible"
        aria-label="Automatizaciones"
      >
        {ORDER.map((type) => {
          const a = byType.get(type)
          return a ? <AutomationCard key={a.id} automation={a} canManage={canManage} /> : null
        })}
      </m.ul>
    </SettingsSection>
  )
}

function useUpdateAutomation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      type,
      body,
    }: {
      type: AutomationType
      body: { enabled?: boolean; config?: Record<string, unknown> }
    }) => api.patch(`/v1/automations/${type}`, body, { schema: automationSchema }),
    onMutate: async ({ type, body }) => {
      await qc.cancelQueries({ queryKey: key })
      const previous = qc.getQueryData<List>(key)
      qc.setQueryData<List>(key, (d) =>
        d
          ? {
              items: d.items.map((a) =>
                a.type === type
                  ? {
                      ...a,
                      enabled: body.enabled ?? a.enabled,
                      config: body.config ? { ...a.config, ...body.config } : a.config,
                    }
                  : a,
              ),
            }
          : d,
      )
      return { previous }
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.previous) qc.setQueryData(key, ctx.previous)
    },
    onSuccess: (a) =>
      qc.setQueryData<List>(key, (d) =>
        d ? { items: d.items.map((x) => (x.type === a.type ? a : x)) } : d,
      ),
  })
}

function AutomationCard({ automation, canManage }: { automation: Automation; canManage: boolean }) {
  const id = useId()
  const meta = META[automation.type]
  const label = AUTOMATION_LABELS[automation.type]
  const update = useUpdateAutomation()
  const [draft, setDraft] = useState<Record<string, unknown>>(automation.config)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const dirty = meta.fields.some((f) => draft[f.key] !== automation.config[f.key])
  const Icon = meta.icon

  const save = () => {
    const parsed = automationConfigSchemas[automation.type].safeParse(draft)
    if (!parsed.success) {
      const next: Record<string, string> = {}
      for (const issue of parsed.error.issues)
        next[String(issue.path[0] ?? '')] = issueMessage(issue)
      setErrors(next)
      return
    }
    setErrors({})
    update.mutate(
      { type: automation.type, body: { config: parsed.data as Record<string, unknown> } },
      { onSuccess: () => toast.success(`${label.title}: cambios guardados`) },
    )
  }

  return (
    <m.li
      variants={staggerItem}
      className={cn(
        // Columna: los campos van al pie para quedar a la misma altura que los de la tarjeta vecina.
        'flex flex-col gap-4 rounded-2xl border p-4 transition-colors duration-300',
        automation.enabled ? 'bg-card' : 'bg-muted/30',
      )}
    >
      <div className="flex items-start gap-3">
        <span
          className={cn(
            'flex size-10 shrink-0 items-center justify-center rounded-xl transition-colors duration-300',
            automation.enabled ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground',
          )}
        >
          <Icon className="size-5" aria-hidden="true" />
        </span>
        <div className="grid flex-1 gap-1">
          <Label htmlFor={`${id}-switch`} className="font-semibold">
            {label.title}
          </Label>
          <p className="text-muted-foreground text-xs leading-relaxed">{label.description}</p>
        </div>
        <Switch
          id={`${id}-switch`}
          checked={automation.enabled}
          disabled={!canManage}
          onCheckedChange={(enabled) =>
            update.mutate(
              { type: automation.type, body: { enabled } },
              {
                onSuccess: () =>
                  toast.success(`${label.title} ${enabled ? 'activada' : 'desactivada'}`),
              },
            )
          }
        />
      </div>
      <fieldset
        disabled={!canManage || !automation.enabled}
        className="mt-auto grid gap-3 border-t pt-4 disabled:opacity-60"
      >
        <div className="flex flex-wrap gap-4">
          {meta.fields.map((f) =>
            f.kind === 'boolean' ? (
              <div key={f.key} className="flex items-center gap-2">
                <Checkbox
                  id={`${id}-${f.key}`}
                  checked={draft[f.key] === true}
                  onCheckedChange={(c) => setDraft((d) => ({ ...d, [f.key]: c === true }))}
                />
                <Label htmlFor={`${id}-${f.key}`} className="font-normal">
                  {f.label}
                </Label>
              </div>
            ) : (
              <div key={f.key} className="grid gap-1.5">
                <Label htmlFor={`${id}-${f.key}`} className="text-xs">
                  {f.label}
                </Label>
                <div className="flex items-center gap-2">
                  <Input
                    id={`${id}-${f.key}`}
                    type="number"
                    inputMode="numeric"
                    min={f.min}
                    max={f.max}
                    className="h-9 w-24 tabular-nums"
                    value={typeof draft[f.key] === 'number' ? String(draft[f.key]) : ''}
                    aria-invalid={errors[f.key] ? true : undefined}
                    aria-describedby={errors[f.key] ? `${id}-${f.key}-error` : undefined}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        [f.key]: e.target.value === '' ? undefined : Number(e.target.value),
                      }))
                    }
                  />
                  <span className="text-muted-foreground text-xs">{f.unit}</span>
                </div>
                {errors[f.key] && (
                  <p id={`${id}-${f.key}-error`} role="alert" className="text-destructive text-xs">
                    {errors[f.key]}
                  </p>
                )}
              </div>
            ),
          )}
        </div>
        <AnimatePresence>
          {dirty && canManage && (
            <m.div
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="flex justify-end gap-2"
            >
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setDraft(automation.config)
                  setErrors({})
                }}
              >
                Descartar
              </Button>
              <Button type="button" size="sm" onClick={save} loading={update.isPending}>
                Guardar
              </Button>
            </m.div>
          )}
        </AnimatePresence>
      </fieldset>
    </m.li>
  )
}
