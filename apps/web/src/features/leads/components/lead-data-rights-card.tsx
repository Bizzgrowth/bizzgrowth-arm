import {
  DATA_REQUEST_CHANNEL_LABELS,
  DATA_REQUEST_KIND_LABELS,
  DATA_REQUEST_TOPIC_LABELS,
  type DataRequest,
} from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { CalendarClock, CheckCheck, Download, Plus, Scale, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardAction,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { formatYmd } from '@/components/ui/date-field'
import { usePermissions } from '@/features/auth/use-permissions'
import { isApiError } from '@/lib/api-client'
import { cn } from '@/lib/utils'
import {
  downloadLeadExport,
  dueText,
  dueTone,
  leadDataRequestsQuery,
  useCloseDataRequest,
  useExtendDataRequest,
} from '../data-rights'
import { DataRequestDialog } from './data-request-dialog'
import { SuppressLeadDialog } from './suppress-lead-dialog'

/*
 * "Derechos del titular" en la ficha del lead (Ley 1581): sus consultas y reclamos con el
 * vencimiento en días hábiles, y las acciones según el permiso — registrar/prorrogar/cerrar
 * (leads:write), exportar sus datos (leads:export) y suprimirlos (leads:delete).
 */

const TONE = {
  default: 'text-muted-foreground',
  warning: 'text-warning-foreground dark:text-warning',
  danger: 'text-destructive',
  muted: 'text-muted-foreground',
} as const

function RequestItem({
  r,
  canWrite,
  onExtend,
  onClose,
}: {
  r: DataRequest
  canWrite: boolean
  onExtend: () => void
  onClose: () => void
}) {
  const open = r.status === 'open'
  return (
    <li className="grid gap-1.5 rounded-xl border p-3 text-sm" data-testid="data-request">
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge variant={open ? (r.kind === 'claim' ? 'warning' : 'soft') : 'secondary'}>
          {DATA_REQUEST_KIND_LABELS[r.kind]}
          {open ? ' en trámite' : ' cerrada'}
        </Badge>
        <span className="font-medium">{DATA_REQUEST_TOPIC_LABELS[r.topic]}</span>
      </div>
      <p className="text-muted-foreground text-xs">
        Recibida el {formatYmd(r.receivedOn)} por {DATA_REQUEST_CHANNEL_LABELS[r.channel]}
        {r.origin === 'chat' ? ' (detectada en el chat)' : ''}
      </p>
      {open ? (
        <p className={cn('flex items-start gap-1.5 text-xs', TONE[dueTone(r)])}>
          <CalendarClock className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          <span>
            Vence el {formatYmd(r.dueOn)} · {dueText(r)}
            {r.extendedAt ? ' · prorrogada' : ''}
          </span>
        </p>
      ) : (
        r.resolution && <p className="text-muted-foreground text-xs">Respuesta: {r.resolution}</p>
      )}
      {r.notes && <p className="text-pretty text-xs">{r.notes}</p>}
      {open && canWrite && (
        <div className="flex flex-wrap gap-2 pt-1">
          {!r.extendedAt && (
            <Button size="sm" variant="outline" onClick={onExtend}>
              <CalendarClock />
              Prorrogar
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={onClose}>
            <CheckCheck />
            Cerrar trámite
          </Button>
        </div>
      )}
    </li>
  )
}

export function LeadDataRightsCard({ leadId, leadName }: { leadId: string; leadName: string }) {
  const { can } = usePermissions()
  const canWrite = can('leads:write')
  const canExport = can('leads:export')
  const canSuppress = can('leads:delete')
  const requests = useQuery(leadDataRequestsQuery(leadId))
  const extend = useExtendDataRequest(leadId)
  const close = useCloseDataRequest(leadId)
  const [creating, setCreating] = useState(false)
  const [extending, setExtending] = useState<DataRequest | null>(null)
  const [closing, setClosing] = useState<DataRequest | null>(null)
  const [suppressing, setSuppressing] = useState(false)
  const [exporting, setExporting] = useState(false)
  if (requests.isError) return null
  const items = requests.data ?? []

  const exportData = async () => {
    setExporting(true)
    const { toast } = await import('@/lib/toast')
    try {
      await downloadLeadExport(leadId)
      toast.success('Datos del titular descargados')
    } catch (e) {
      toast.error(isApiError(e) ? e.message : 'No se pudieron exportar los datos')
    } finally {
      setExporting(false)
    }
  }

  return (
    <Card data-testid="lead-data-rights">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Scale className="size-4 text-muted-foreground" aria-hidden="true" />
          Derechos del titular
        </CardTitle>
        {canWrite && (
          <CardAction>
            <Button size="sm" variant="ghost" onClick={() => setCreating(true)}>
              <Plus />
              Registrar
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="grid gap-3">
        {requests.isPending ? null : items.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            Sin consultas ni reclamos. Si el titular pide conocer, corregir o borrar sus datos,
            regístralo aquí: el plazo se calcula en días hábiles (Ley 1581).
          </p>
        ) : (
          <ul className="grid gap-2">
            {items.map((r) => (
              <RequestItem
                key={r.id}
                r={r}
                canWrite={canWrite}
                onExtend={() => setExtending(r)}
                onClose={() => setClosing(r)}
              />
            ))}
          </ul>
        )}
      </CardContent>
      {(canExport || canSuppress) && (
        <CardFooter className="flex flex-wrap gap-2 border-t pt-4">
          {canExport && (
            <Button size="sm" variant="outline" loading={exporting} onClick={exportData}>
              <Download />
              Exportar datos
            </Button>
          )}
          {canSuppress && (
            <Button
              size="sm"
              variant="ghost"
              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
              onClick={() => setSuppressing(true)}
            >
              <Trash2 />
              Suprimir datos
            </Button>
          )}
        </CardFooter>
      )}

      {canWrite && <DataRequestDialog leadId={leadId} open={creating} onOpenChange={setCreating} />}
      <ConfirmDialog
        open={extending !== null}
        onOpenChange={(o) => !o && setExtending(null)}
        title="Prorrogar el plazo"
        description={
          extending
            ? `La ley permite ${extending.kind === 'claim' ? '8' : '5'} días hábiles más, una vez, informando al titular el motivo y la nueva fecha.`
            : undefined
        }
        confirmLabel="Prorrogar"
        loading={extend.isPending}
        reason={{ label: 'Motivo informado al titular', required: true, maxLength: 500 }}
        onConfirm={(reason) =>
          extending &&
          extend.mutate({ id: extending.id, reason }, { onSuccess: () => setExtending(null) })
        }
      />
      <ConfirmDialog
        open={closing !== null}
        onOpenChange={(o) => !o && setClosing(null)}
        title="Cerrar el trámite"
        description="Registra la respuesta que se le dio al titular (qué se hizo y cuándo se le informó)."
        confirmLabel="Cerrar trámite"
        loading={close.isPending}
        reason={{
          label: 'Respuesta dada al titular',
          required: true,
          maxLength: 2000,
          placeholder: 'Ej. Se le enviaron sus datos por correo el 12 de noviembre.',
        }}
        onConfirm={(resolution) =>
          closing &&
          close.mutate({ id: closing.id, resolution }, { onSuccess: () => setClosing(null) })
        }
      />
      {canSuppress && (
        <SuppressLeadDialog
          leadId={leadId}
          name={leadName}
          open={suppressing}
          onOpenChange={setSuppressing}
        />
      )}
    </Card>
  )
}
