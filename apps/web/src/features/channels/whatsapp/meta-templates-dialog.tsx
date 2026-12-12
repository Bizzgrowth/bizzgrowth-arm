import {
  type MetaTemplatesState,
  metaTemplatesStateSchema,
  type WhatsappNumber,
  type WhatsappRoute,
} from '@inmobiliaria/contracts'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FilePlus2, RefreshCw } from 'lucide-react'
import { formatRelative } from '@/components/shared/formatters'
import { QueryErrorState } from '@/components/shared/query-error-state'
import { ResponsiveDialog } from '@/components/shared/responsive-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { TabSkeleton } from '@/features/settings/components/settings-section'
import { api } from '@/lib/api-client'
import { templatesQuery, whatsappKeys } from './api'

/*
 * Plantillas de Meta de una vía (CANALES-Y-BANDEJA.md §4.3): estado de cada una (aprobada, en
 * revisión, rechazada con motivo, pausada, falta) y "Crear las que faltan" / "Actualizar" (el mismo
 * `templates/sync`). Sin plantillas aprobadas, los avisos fuera de 24 h no salen.
 */

type Status = MetaTemplatesState['templates'][number]['status']

const STATUS: Record<
  Status,
  { label: string; variant: 'success' | 'warning' | 'destructive' | 'secondary' }
> = {
  approved: { label: 'Aprobada', variant: 'success' },
  pending: { label: 'En revisión', variant: 'warning' },
  rejected: { label: 'Rechazada', variant: 'destructive' },
  paused: { label: 'Pausada', variant: 'warning' },
  disabled: { label: 'Desactivada', variant: 'destructive' },
  missing: { label: 'Falta', variant: 'secondary' },
}

export function MetaTemplatesDialog({
  target,
  onClose,
}: {
  target: { number: WhatsappNumber; route: WhatsappRoute } | null
  onClose: () => void
}) {
  return (
    <ResponsiveDialog
      open={target !== null}
      onOpenChange={(o) => !o && onClose()}
      title="Plantillas de mensajes (Meta)"
      description="Meta exige plantillas aprobadas para escribir a un cliente después de 24 horas sin respuesta (recordatorios y avisos de citas)."
      className="sm:max-w-2xl"
    >
      {target && <TemplatesBody numberId={target.number.id} routeId={target.route.id} />}
    </ResponsiveDialog>
  )
}

function TemplatesBody({ numberId, routeId }: { numberId: string; routeId: string }) {
  const qc = useQueryClient()
  const query = useQuery(templatesQuery(numberId, routeId))
  const sync = useMutation({
    mutationFn: () =>
      api.post(`/v1/whatsapp/numbers/${numberId}/routes/${routeId}/templates/sync`, undefined, {
        schema: metaTemplatesStateSchema,
      }),
    meta: { successMessage: 'Plantillas actualizadas' },
    onSuccess: (data) => qc.setQueryData(whatsappKeys.templates(numberId, routeId), data),
  })

  if (query.isPending) return <TabSkeleton rows={4} bare />
  if (query.isError) return <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
  const state = query.data
  const missing = state.templates.filter((t) => t.status === 'missing').length
  const approved = state.templates.filter((t) => t.status === 'approved').length

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted-foreground text-sm">
          <span className="font-semibold text-foreground tabular-nums">
            {approved} de {state.templates.length}
          </span>{' '}
          aprobadas · idioma {state.language}
          {state.checkedAt && ` · revisadas ${formatRelative(state.checkedAt)}`}
        </p>
        <Button
          size="sm"
          variant={missing ? 'default' : 'outline'}
          loading={sync.isPending}
          onClick={() => sync.mutate()}
        >
          {missing ? <FilePlus2 /> : <RefreshCw />}
          {missing ? `Crear las que faltan (${missing})` : 'Actualizar'}
        </Button>
      </div>
      <ul className="grid divide-y rounded-xl border" aria-label="Plantillas">
        {state.templates.map((t) => {
          const s = STATUS[t.status]
          return (
            <li key={t.name} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2.5">
              <span className="grid min-w-0 flex-1 basis-48 gap-0.5">
                <code className="truncate font-mono text-xs">{t.name}</code>
                <span className="text-muted-foreground text-xs">
                  {t.category.toLowerCase()} · {t.language}
                  {t.reason && ` · ${t.reason}`}
                </span>
              </span>
              <Badge variant={s.variant}>{s.label}</Badge>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
