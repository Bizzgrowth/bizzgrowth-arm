import {
  DOCUMENT_MAX_BYTES,
  DOCUMENT_MIME_TYPES,
  type Document,
  type DocumentStatus,
  documentSchema,
  type Paginated,
} from '@inmobiliaria/contracts'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  FileType2,
  Loader2,
  RefreshCw,
  Trash2,
} from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { useState } from 'react'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { FileDropzone } from '@/components/shared/file-dropzone'
import { formatBytes, formatInteger, formatRelative } from '@/components/shared/formatters'
import { QueryErrorState } from '@/components/shared/query-error-state'
import { RowActionsMenu } from '@/components/shared/row-actions-menu'
import type { SectionProps } from '@/components/shared/sectioned-page'
import { ActionContextMenu, tidyEntries } from '@/components/ui/action-menu'
import { Badge } from '@/components/ui/badge'
import { EmptyState } from '@/components/ui/empty-state'
import { Switch } from '@/components/ui/switch'
import { SettingsSection, TabSkeleton } from '@/features/settings/components/settings-section'
import { documentsQuery } from '@/features/settings/queries'
import { api } from '@/lib/api-client'
import { DOCUMENT_STATUS_LABELS } from '@/lib/labels'
import { toast } from '@/lib/toast'
import { listItem, spring } from '@/motion/presets'

const STATUS: Record<
  DocumentStatus,
  { label: string; variant: 'secondary' | 'soft' | 'success' | 'destructive' }
> = {
  pending: { label: DOCUMENT_STATUS_LABELS.pending, variant: 'secondary' },
  processing: { label: DOCUMENT_STATUS_LABELS.processing, variant: 'soft' },
  ready: { label: DOCUMENT_STATUS_LABELS.ready, variant: 'success' },
  error: { label: DOCUMENT_STATUS_LABELS.error, variant: 'destructive' },
}

const key = documentsQuery.queryKey
const busy = (d: Document) => d.status === 'pending' || d.status === 'processing'

export default function DocumentsTab({ canManage }: SectionProps) {
  const qc = useQueryClient()
  const query = useQuery({
    ...documentsQuery,
    // Mientras haya documentos en cola o procesándose, sondea cada 4 s.
    refetchInterval: (q) => (q.state.data?.items.some(busy) ? 4000 : false),
  })
  const [deleting, setDeleting] = useState<Document | null>(null)

  const setItems = (fn: (items: Document[]) => Document[]) =>
    qc.setQueryData<Paginated<Document>>(key, (p) => (p ? { ...p, items: fn(p.items) } : p))

  const upload = useMutation({
    mutationFn: (file: File) => {
      const form = new FormData()
      form.append('file', file)
      return api.post('/v1/documents', form, { schema: documentSchema })
    },
    onSuccess: (doc) => {
      setItems((items) => [doc, ...items])
      toast.success(`"${doc.filename}" subido. Lo estamos procesando`)
    },
  })

  const reprocess = useMutation({
    mutationFn: (id: string) =>
      api.post(`/v1/documents/${id}/reprocess`, undefined, { schema: documentSchema }),
    meta: { successMessage: 'Documento enviado a procesar de nuevo' },
    onSuccess: (doc) => setItems((items) => items.map((d) => (d.id === doc.id ? doc : d))),
  })

  // Si el Empleado IA puede usar el documento. Aplica en el siguiente mensaje (sin reprocesar).
  const visibility = useMutation({
    mutationFn: (v: { id: string; visibleToBot: boolean }) =>
      api.patch(
        `/v1/documents/${v.id}`,
        { visibleToBot: v.visibleToBot },
        { schema: documentSchema },
      ),
    onMutate: (v) =>
      setItems((items) =>
        items.map((d) => (d.id === v.id ? { ...d, visibleToBot: v.visibleToBot } : d)),
      ),
    onError: (_e, v) =>
      setItems((items) =>
        items.map((d) => (d.id === v.id ? { ...d, visibleToBot: !v.visibleToBot } : d)),
      ),
    onSuccess: (doc) => {
      setItems((items) => items.map((d) => (d.id === doc.id ? doc : d)))
      toast.success(
        doc.visibleToBot
          ? `El Empleado IA ya puede usar "${doc.filename}"`
          : `El Empleado IA ya no usa "${doc.filename}"`,
      )
    },
  })

  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/v1/documents/${id}`),
    meta: { successMessage: 'Documento eliminado' },
    onSuccess: (_d, id) => setItems((items) => items.filter((d) => d.id !== id)),
  })

  if (query.isPending) return <TabSkeleton rows={3} />
  if (query.isError) return <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
  const docs = query.data.items
  const ready = docs.filter((d) => d.status === 'ready' && d.visibleToBot)

  return (
    <SettingsSection
      title="Documentos del Empleado IA"
      description="Sube reglamentos, políticas y preguntas frecuentes: el Empleado IA consulta solo los que tengan encendido «Lo usa el Empleado IA». No subas contratos ni datos de propietarios: cédulas, teléfonos y cifras internas se ocultan antes de llegar a la IA, pero lo privado no debe estar aquí."
      readOnly={!canManage}
      actions={
        ready.length > 0 && (
          <Badge variant="success">
            <CheckCircle2 />
            {ready.length} listo{ready.length === 1 ? '' : 's'} para consultar
          </Badge>
        )
      }
    >
      <div className="grid gap-5">
        {canManage && (
          <FileDropzone
            accept={DOCUMENT_MIME_TYPES}
            maxBytes={DOCUMENT_MAX_BYTES}
            multiple
            busy={upload.isPending}
            onFiles={(files) => {
              for (const f of files) upload.mutate(f)
            }}
            onReject={(msg) => toast.error(msg)}
            title="Arrastra tus documentos o haz clic para elegirlos"
            hint={`PDF, TXT o Markdown · máximo ${formatBytes(DOCUMENT_MAX_BYTES)} por archivo`}
          />
        )}
        {docs.length === 0 ? (
          <EmptyState
            titleAs="h4"
            icon={FileText}
            title="Aún no hay documentos"
            description="Con documentos, el Empleado IA responde preguntas sobre requisitos, contratos y procesos sin escalar."
          />
        ) : (
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-2" aria-label="Documentos">
            <AnimatePresence initial={false}>
              {docs.map((d) => {
                const entries = tidyEntries([
                  {
                    type: 'item',
                    id: 'open',
                    icon: <ExternalLink />,
                    label: 'Abrir archivo',
                    render: (content) => (
                      <a href={d.fileUrl} target="_blank" rel="noreferrer">
                        {content}
                      </a>
                    ),
                  },
                  canManage && {
                    type: 'item',
                    id: 'visibility',
                    icon: d.visibleToBot ? <EyeOff /> : <Eye />,
                    label: d.visibleToBot
                      ? 'Que el Empleado IA no lo use'
                      : 'Que lo use el Empleado IA',
                    disabled: visibility.isPending,
                    onSelect: () => visibility.mutate({ id: d.id, visibleToBot: !d.visibleToBot }),
                  },
                  canManage &&
                    (d.status === 'error' || d.status === 'ready') && {
                      type: 'item',
                      id: 'reprocess',
                      icon: <RefreshCw />,
                      label: 'Procesar de nuevo',
                      disabled: reprocess.isPending,
                      onSelect: () => reprocess.mutate(d.id),
                    },
                  canManage && { type: 'separator', id: 'sep-delete' },
                  canManage && {
                    type: 'item',
                    id: 'delete',
                    icon: <Trash2 />,
                    label: 'Eliminar',
                    destructive: true,
                    onSelect: () => setDeleting(d),
                  },
                ])
                return (
                  <ActionContextMenu key={d.id} entries={entries}>
                    <m.li
                      layout
                      variants={listItem}
                      initial="hidden"
                      animate="visible"
                      exit="exit"
                      transition={spring.layout}
                      className="flex flex-col gap-3 rounded-xl border p-3 sm:flex-row sm:items-center"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                          {d.mimeType === 'application/pdf' ? (
                            <FileText className="size-5" aria-hidden="true" />
                          ) : (
                            <FileType2 className="size-5" aria-hidden="true" />
                          )}
                        </span>
                        <div className="grid min-w-0 gap-0.5">
                          <p className="truncate font-medium text-sm">{d.filename}</p>
                          <p className="text-muted-foreground text-xs">
                            {formatBytes(d.fileSize)} · subido {formatRelative(d.createdAt)}
                            {d.status === 'ready' && d.chunkCount !== null
                              ? ` · ${formatInteger(d.chunkCount)} fragmentos`
                              : ''}
                          </p>
                          {d.status === 'error' && d.errorMessage && (
                            <p className="flex items-start gap-1 text-destructive text-xs">
                              <AlertTriangle
                                className="mt-px size-3.5 shrink-0"
                                aria-hidden="true"
                              />
                              {d.errorMessage}
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 pl-13 sm:flex-nowrap sm:pl-0">
                        <div className="mr-1 flex items-center gap-2 text-xs">
                          <Switch
                            id={`doc-ia-${d.id}`}
                            checked={d.visibleToBot}
                            disabled={!canManage || visibility.isPending}
                            onCheckedChange={(v) =>
                              visibility.mutate({ id: d.id, visibleToBot: v })
                            }
                            aria-label={`Lo usa el Empleado IA: ${d.filename}`}
                          />
                          <span
                            aria-hidden="true"
                            className={d.visibleToBot ? '' : 'text-muted-foreground'}
                          >
                            {d.visibleToBot ? 'Lo usa el Empleado IA' : 'No lo usa'}
                          </span>
                        </div>
                        <DocumentStatusBadge status={d.status} />
                        <RowActionsMenu entries={entries} label={`Acciones de ${d.filename}`} />
                      </div>
                    </m.li>
                  </ActionContextMenu>
                )
              })}
            </AnimatePresence>
          </ul>
        )}
      </div>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`¿Eliminar "${deleting?.filename ?? ''}"?`}
        description="El Empleado IA dejará de usar su contenido. Se borran el archivo y sus fragmentos."
        confirmLabel="Eliminar"
        destructive
        loading={remove.isPending}
        onConfirm={() =>
          deleting && remove.mutate(deleting.id, { onSettled: () => setDeleting(null) })
        }
      />
    </SettingsSection>
  )
}

function DocumentStatusBadge({ status }: { status: DocumentStatus }) {
  const meta = STATUS[status]
  return (
    <Badge variant={meta.variant}>
      {status === 'processing' && <Loader2 className="animate-spin motion-reduce:animate-none" />}
      {status === 'pending' && <Clock />}
      {status === 'ready' && <CheckCircle2 />}
      {status === 'error' && <AlertTriangle />}
      {meta.label}
    </Badge>
  )
}
