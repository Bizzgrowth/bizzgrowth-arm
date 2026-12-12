import type { TeamReportSettings, TeamReportsView } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { Eye, Flame, Info, SearchX } from 'lucide-react'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { QueryErrorState } from '@/components/shared/query-error-state'
import { Button } from '@/components/ui/button'
import { alertsQuery } from '@/features/ai-alerts/api'
import { RangeField } from '@/features/settings/components/range-field'
import { SaveBar } from '@/features/settings/components/save-bar'
import {
  InlineNotice,
  SettingsSection,
  TabSkeleton,
} from '@/features/settings/components/settings-section'
import { teamReportsQuery, usePreviewTeamReports, useSaveTeamReports } from './api'
import { DailyBlock } from './daily-block'
import { WhatsAppBubble } from './fields'
import { HotLeadBlock } from './hot-lead-block'

/*
 * Configuración › Notificaciones › «Resúmenes y alertas al equipo» (solo el
 * admin): resumen diario al grupo, alerta de cliente caliente y umbral de la demanda insatisfecha.
 * Todo apagado por defecto. La vista previa usa lo que está en el formulario, sin guardarlo.
 */

const lastFmt = new Intl.DateTimeFormat('es-CO', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  hour: 'numeric',
  minute: '2-digit',
})

export function TeamReportsSection({ canManage }: { canManage: boolean }) {
  const query = useQuery({ ...teamReportsQuery, enabled: canManage })
  if (!canManage) return null
  if (query.isPending) return <TabSkeleton rows={3} />
  if (query.isError) return <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
  return <TeamReportsForm view={query.data} />
}

const same = (a: TeamReportSettings, b: TeamReportSettings) =>
  JSON.stringify(a) === JSON.stringify(b)

function TeamReportsForm({ view }: { view: TeamReportsView }) {
  const targetsQuery = useQuery(alertsQuery('tenant'))
  const targets = targetsQuery.data?.targets ?? []
  const save = useSaveTeamReports()
  const preview = usePreviewTeamReports()
  const [draft, setDraft] = useState<TeamReportSettings>(view.settings)
  const dirty = !same(draft, view.settings)
  const dirtyRef = useRef(dirty)
  dirtyRef.current = dirty
  const seen = useRef(view)
  useEffect(() => {
    if (seen.current === view) return
    seen.current = view
    if (!dirtyRef.current) setDraft(view.settings)
  }, [view])

  const missingTarget = draft.daily.enabled && draft.daily.targetIds.length === 0
  const missingDays = draft.daily.enabled && draft.daily.days.length === 0
  const invalid = missingTarget || missingDays

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!dirty || invalid) return
    save.mutate(draft, { onSuccess: (v) => setDraft(v.settings) })
  }

  return (
    <form onSubmit={submit} noValidate className="grid gap-6">
      <SettingsSection
        title={
          <span className="inline-flex items-center gap-2">
            <Flame className="size-4 text-primary" aria-hidden="true" />
            Resúmenes y alertas al equipo
          </span>
        }
        description="Mensajes automáticos para tu equipo por los destinos de arriba (grupo de WhatsApp, celulares o correos). Se arman con tus datos, sin IA: no gastan saldo. Todo empieza apagado."
        contentClassName="grid gap-4"
      >
        <DailyBlock
          value={draft.daily}
          targets={targets}
          timezone={view.timezone}
          disabled={save.isPending}
          onChange={(p) => setDraft((d) => ({ ...d, daily: { ...d.daily, ...p } }))}
        />
        {missingTarget && (
          <InlineNotice tone="warning" icon={<Info />}>
            Elige al menos un destino para el resumen diario.
          </InlineNotice>
        )}
        {missingDays && (
          <InlineNotice tone="warning" icon={<Info />}>
            Elige al menos un día para el resumen diario.
          </InlineNotice>
        )}
        {view.lastDailyAt && (
          <p className="text-muted-foreground text-xs">
            Último resumen: {lastFmt.format(new Date(view.lastDailyAt))}
          </p>
        )}
        <HotLeadBlock
          value={draft.hotLead}
          targets={targets}
          disabled={save.isPending}
          onChange={(p) => setDraft((d) => ({ ...d, hotLead: { ...d.hotLead, ...p } }))}
        />
        <div className="grid gap-3 rounded-xl border p-4">
          <p className="inline-flex items-center gap-2 font-medium text-sm">
            <SearchX className="size-4 text-muted-foreground" aria-hidden="true" />
            Lo que piden y no hay
          </p>
          <p className="text-pretty text-muted-foreground text-xs">
            En el Dashboard se agrupan las búsquedas del Empleado IA que no encontraron lo que el
            cliente pedía. Aquí decides desde cuántos resultados cuenta como «no hay».
          </p>
          <RangeField
            id="tr-demand-few"
            label="Contar las búsquedas con hasta"
            value={draft.demand.fewResultsMax}
            min={0}
            max={5}
            unit="resultados"
            disabled={save.isPending}
            onChange={(fewResultsMax) => setDraft((d) => ({ ...d, demand: { fewResultsMax } }))}
          />
        </div>
      </SettingsSection>

      <SettingsSection
        title="Vista previa"
        description="Así llegarían hoy, con lo que tienes en el formulario (aún sin guardar). El resumen usa tus datos reales; el cliente caliente es un ejemplo."
        actions={
          <Button
            type="button"
            variant="outline"
            size="sm"
            loading={preview.isPending}
            onClick={() => preview.mutate(draft)}
          >
            <Eye />
            {preview.data ? 'Actualizar' : 'Ver vista previa'}
          </Button>
        }
        contentClassName="grid gap-4 md:grid-cols-2"
      >
        {preview.isError && (
          <InlineNotice tone="destructive" className="md:col-span-2">
            No se pudo armar la vista previa. Intenta de nuevo.
          </InlineNotice>
        )}
        {preview.data ? (
          <>
            <div className="grid min-w-0 content-start gap-2">
              <p className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
                Resumen diario
              </p>
              {preview.data.daily ? (
                <WhatsAppBubble text={preview.data.daily} />
              ) : (
                <InlineNotice tone="info" icon={<Info />}>
                  Hoy no se enviaría nada: todo está en cero. Enciende «Enviarlo aunque no haya
                  novedades» si quieres recibir un mensaje corto.
                </InlineNotice>
              )}
            </div>
            <div className="grid min-w-0 content-start gap-2">
              <p className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
                Cliente caliente (ejemplo)
              </p>
              <WhatsAppBubble text={preview.data.hotLead} />
            </div>
          </>
        ) : (
          !preview.isError && (
            <p className="text-muted-foreground text-sm md:col-span-2">
              Toca «Ver vista previa» para ver los mensajes.
            </p>
          )
        )}
      </SettingsSection>
      <SaveBar
        visible={dirty}
        saving={save.isPending}
        onDiscard={() => setDraft(view.settings)}
        label={invalid ? 'Revisa lo marcado' : undefined}
      />
    </form>
  )
}
