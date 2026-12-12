import {
  bogotaDate,
  DATA_REQUEST_CHANNEL_LABELS,
  DATA_REQUEST_CHANNELS,
  DATA_REQUEST_KIND_LABELS,
  DATA_REQUEST_KINDS,
  DATA_REQUEST_TERMS,
  DATA_REQUEST_TOPIC_KIND,
  DATA_REQUEST_TOPIC_LABELS,
  DATA_REQUEST_TOPICS,
  type DataRequestChannel,
  type DataRequestKind,
  type DataRequestTopic,
  dataRequestDueOn,
} from '@inmobiliaria/contracts'
import { useEffect, useState } from 'react'
import { ResponsiveDialog } from '@/components/shared/responsive-dialog'
import { Button } from '@/components/ui/button'
import { DateField, formatYmd } from '@/components/ui/date-field'
import { FormField } from '@/components/ui/form-field'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useCreateDataRequest } from '../data-rights'

/*
 * Registrar una consulta o un reclamo que el titular presentó por fuera del chat (correo,
 * teléfono, en persona…). El vencimiento se calcula en días hábiles colombianos y se muestra
 * antes de guardar. "Revocar la autorización" además excluye el contacto (el asistente deja de
 * escribirle) y deja la evidencia.
 */
export function DataRequestDialog({
  leadId,
  open,
  onOpenChange,
}: {
  leadId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const create = useCreateDataRequest(leadId)
  const today = bogotaDate(new Date())
  const [topic, setTopic] = useState<DataRequestTopic>('access')
  const [kind, setKind] = useState<DataRequestKind>('query')
  const [channel, setChannel] = useState<DataRequestChannel>('email')
  const [receivedOn, setReceivedOn] = useState(today)
  const [notes, setNotes] = useState('')

  useEffect(() => {
    if (!open) return
    setTopic('access')
    setKind('query')
    setChannel('email')
    setReceivedOn(bogotaDate(new Date()))
    setNotes('')
  }, [open])

  const due = dataRequestDueOn(kind, receivedOn)
  const days = DATA_REQUEST_TERMS[kind].days

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={(o) => {
        if (!create.isPending) onOpenChange(o)
      }}
      title="Registrar solicitud del titular"
      description="Consulta o reclamo sobre sus datos personales (Ley 1581 de 2012, arts. 14 y 15)."
      dirty="auto"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={create.isPending}>
            Cancelar
          </Button>
          <Button
            loading={create.isPending}
            onClick={() =>
              create.mutate(
                { kind, topic, channel, receivedOn, notes: notes.trim() || null },
                { onSuccess: () => onOpenChange(false) },
              )
            }
          >
            Registrar
          </Button>
        </>
      }
    >
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <FormField label="Qué pide" className="sm:col-span-2">
          <Select
            value={topic}
            onValueChange={(v) => {
              const next = v as DataRequestTopic
              setTopic(next)
              setKind(DATA_REQUEST_TOPIC_KIND[next])
            }}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {DATA_REQUEST_TOPICS.map((t) => (
                <SelectItem key={t} value={t}>
                  {DATA_REQUEST_TOPIC_LABELS[t]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
        <FormField label="Tipo">
          <Select value={kind} onValueChange={(v) => setKind(v as DataRequestKind)}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {DATA_REQUEST_KINDS.map((k) => (
                <SelectItem key={k} value={k}>
                  {DATA_REQUEST_KIND_LABELS[k]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
        <FormField label="Por dónde llegó">
          <Select value={channel} onValueChange={(v) => setChannel(v as DataRequestChannel)}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {DATA_REQUEST_CHANNELS.map((c) => (
                <SelectItem key={c} value={c}>
                  {DATA_REQUEST_CHANNEL_LABELS[c]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
        <FormField label="Fecha de recibo">
          <DateField
            value={receivedOn}
            max={today}
            clearable={false}
            onChange={(v) => setReceivedOn(v ?? today)}
          />
        </FormField>
        <div
          className="grid gap-0.5 self-end rounded-xl border bg-muted/30 px-3 py-2 text-sm"
          aria-live="polite"
        >
          <span className="text-muted-foreground text-xs">Término legal: {days} días hábiles</span>
          <span className="font-medium">Vence el {formatYmd(due)}</span>
        </div>
        <FormField
          label="Detalle (opcional)"
          className="sm:col-span-2"
          description="Lo que pidió, sin copiar documentos de identidad."
        >
          <Textarea
            rows={3}
            maxLength={2000}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Ej. Escribió al correo pidiendo copia de sus datos."
          />
        </FormField>
        {topic === 'revocation' && (
          <p className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm sm:col-span-2">
            Al registrar la revocatoria, el Empleado IA deja de escribirle a este cliente y queda la
            evidencia en «Autorización de datos».
          </p>
        )}
      </div>
    </ResponsiveDialog>
  )
}
