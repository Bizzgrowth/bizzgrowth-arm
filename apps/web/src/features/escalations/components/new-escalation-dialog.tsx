import { zodResolver } from '@hookform/resolvers/zod'
import {
  ESCALATION_ATTACHMENT_MAX_BYTES,
  ESCALATION_ATTACHMENT_MIME_TYPES,
  ESCALATION_CATEGORIES,
  ESCALATION_PRIORITIES,
  type EscalationCreateResult,
  escalationAttachmentSchema,
  escalationCreateResultSchema,
} from '@inmobiliaria/contracts'
import { useQueryClient } from '@tanstack/react-query'
import { FileText, House, UserRound, X } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { z } from 'zod'
import { EntityPicker, type PickerOption } from '@/components/shared/entity-picker'
import { FileDropzone } from '@/components/shared/file-dropzone'
import { formatBytes } from '@/components/shared/formatters'
import { formatPhone } from '@/components/shared/phone-input'
import { ResponsiveDialog } from '@/components/shared/responsive-dialog'
import { Button } from '@/components/ui/button'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useLeadOptions } from '@/features/appointments/queries'
import { usePropertyOptions } from '@/features/properties/queries'
import { api, isApiError } from '@/lib/api-client'
import { ESCALATION_CATEGORY_LABELS, ESCALATION_PRIORITY_LABELS } from '@/lib/labels'
import { toast } from '@/lib/toast'
import { escalationKeys } from '../api'

/** Máximo de archivos por escalación al crearla (luego se pueden agregar más en el detalle). */
export const NEW_ESCALATION_MAX_FILES = 10

const NONE = '__none__'

const formSchema = z
  .object({
    propertyId: z.string().nullable(),
    leadId: z.string().nullable(),
    problemCategory: z.enum(ESCALATION_CATEGORIES).nullable(),
    priority: z.enum(ESCALATION_PRIORITIES),
    reason: z
      .string()
      .trim()
      .min(5, 'Describe el problema (mínimo 5 caracteres)')
      .max(500, 'Máximo 500 caracteres'),
    reasonDetail: z.string().trim().max(5000),
    reporterName: z.string().trim().max(120),
  })
  .refine((v) => Boolean(v.propertyId || v.leadId), {
    message: 'Indica el inmueble o el lead relacionado',
    path: ['propertyId'],
  })
type FormValues = z.infer<typeof formSchema>

const DEFAULTS: FormValues = {
  propertyId: null,
  leadId: null,
  problemCategory: null,
  priority: 'normal',
  reason: '',
  reasonDetail: '',
  reporterName: '',
}

interface PendingFile {
  id: string
  file: File
  preview: string | null
}

/** Sube los adjuntos uno a uno; devuelve cuántos fallaron. */
async function uploadAll(escalationId: string, files: PendingFile[]): Promise<number> {
  let failed = 0
  for (const f of files) {
    const form = new FormData()
    form.set('file', f.file)
    try {
      await api.post(`/v1/escalations/${escalationId}/attachments`, form, {
        schema: escalationAttachmentSchema,
      })
    } catch {
      failed += 1
    }
  }
  return failed
}

/**
 * Nueva escalación desde el panel con fotos del problema (E-1 de v1). Se crea la escalación
 * (`POST /v1/escalations`, deduplicada por lead y motivo en la API) y luego se suben las fotos
 * o PDF como adjuntos. Diálogo en escritorio y Drawer en móvil.
 */
export function NewEscalationDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: (escalation: EscalationCreateResult) => void
}) {
  const formId = useId()
  const qc = useQueryClient()
  const [files, setFiles] = useState<PendingFile[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [propertySearch, setPropertySearch] = useState('')
  const [leadSearch, setLeadSearch] = useState('')
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: DEFAULTS,
    mode: 'onTouched',
  })
  const { errors } = form.formState
  const properties = usePropertyOptions(propertySearch, open)
  const leads = useLeadOptions(leadSearch, open)

  // Las vistas previas son URL locales: se liberan al quitarlas, al cerrar y al desmontar.
  const filesRef = useRef(files)
  filesRef.current = files
  useEffect(
    () => () => {
      for (const f of filesRef.current) if (f.preview) URL.revokeObjectURL(f.preview)
    },
    [],
  )

  const propertyOptions: PickerOption[] = useMemo(
    () =>
      (properties.data ?? []).map((p) => ({
        value: p.id,
        label: p.propertyCode ? `${p.propertyCode} · ${p.title}` : p.title,
        description: [p.zone, p.city].filter(Boolean).join(', '),
        leading: <House className="size-4 text-muted-foreground" aria-hidden="true" />,
      })),
    [properties.data],
  )
  const leadOptions: PickerOption[] = useMemo(
    () =>
      (leads.data ?? []).map((l) => ({
        value: l.id,
        label: l.name ?? formatPhone(l.phone),
        description: formatPhone(l.phone),
        leading: <UserRound className="size-4 text-muted-foreground" aria-hidden="true" />,
      })),
    [leads.data],
  )

  const reset = () => {
    form.reset(DEFAULTS)
    for (const f of files) if (f.preview) URL.revokeObjectURL(f.preview)
    setFiles([])
    setPropertySearch('')
    setLeadSearch('')
  }
  const close = (o: boolean) => {
    if (submitting) return
    if (!o) reset()
    onOpenChange(o)
  }

  const addFiles = (incoming: File[]) => {
    setFiles((prev) => {
      const room = NEW_ESCALATION_MAX_FILES - prev.length
      if (incoming.length > room) {
        toast.error(`Puedes adjuntar hasta ${NEW_ESCALATION_MAX_FILES} archivos al crearla`)
      }
      return [
        ...prev,
        ...incoming.slice(0, Math.max(0, room)).map((file) => ({
          id: `${file.name}-${file.size}-${file.lastModified}-${Math.random().toString(36).slice(2)}`,
          file,
          preview: file.type.startsWith('image/') ? URL.createObjectURL(file) : null,
        })),
      ]
    })
  }

  const submit = form.handleSubmit(async (v) => {
    setSubmitting(true)
    try {
      const created = await api.post(
        '/v1/escalations',
        {
          propertyId: v.propertyId,
          leadId: v.leadId,
          problemCategory: v.problemCategory,
          priority: v.priority,
          reason: v.reason,
          reasonDetail: v.reasonDetail || null,
          reporterName: v.reporterName || null,
        },
        { schema: escalationCreateResultSchema },
      )
      const failed = files.length > 0 ? await uploadAll(created.id, files) : 0
      void qc.invalidateQueries({ queryKey: escalationKeys.all })
      if (failed > 0) {
        toast.warning(
          `La escalación ${created.ticketNumber} se creó, pero ${failed === 1 ? '1 archivo no se pudo subir' : `${failed} archivos no se pudieron subir`}. Puedes agregarlos desde el detalle.`,
        )
      } else if (created.deduplicated) {
        toast.info(
          `Ya había una escalación abierta (${created.ticketNumber}): se agregó al historial`,
        )
      } else {
        toast.success(`Escalación ${created.ticketNumber} creada`)
      }
      reset()
      onOpenChange(false)
      onCreated(created)
    } catch (e) {
      toast.error(isApiError(e) ? e.message : 'No se pudo crear la escalación')
    } finally {
      setSubmitting(false)
    }
  })

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={close}
      dirty={form.formState.isDirty || files.length > 0}
      title="Nueva escalación"
      description="Registra un problema reportado (daño, queja, solicitud) con sus fotos para que el equipo lo atienda."
      className="sm:max-w-2xl"
      footer={
        <>
          <Button variant="outline" onClick={() => close(false)} disabled={submitting}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} loading={submitting}>
            {files.length > 0
              ? `Crear y subir ${files.length} ${files.length === 1 ? 'archivo' : 'archivos'}`
              : 'Crear escalación'}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        onSubmit={submit}
        className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4"
      >
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <FormField
            label="Inmueble"
            error={errors.propertyId?.message}
            className="min-w-0 grid-cols-[minmax(0,1fr)]"
          >
            <Controller
              control={form.control}
              name="propertyId"
              render={({ field }) => (
                <EntityPicker
                  title="Elegir inmueble"
                  placeholder="Selecciona el inmueble"
                  searchPlaceholder="Buscar por código, título o barrio"
                  emptyText="Sin inmuebles con ese criterio"
                  value={field.value}
                  onChange={(value) => {
                    field.onChange(value)
                    void form.trigger('propertyId')
                  }}
                  options={propertyOptions}
                  search={propertySearch}
                  onSearchChange={setPropertySearch}
                  loading={properties.isFetching}
                  clearable
                />
              )}
            />
          </FormField>
          <FormField label="Lead (opcional)" className="min-w-0 grid-cols-[minmax(0,1fr)]">
            <Controller
              control={form.control}
              name="leadId"
              render={({ field }) => (
                <EntityPicker
                  title="Elegir lead"
                  placeholder="Cliente que reporta"
                  searchPlaceholder="Buscar por nombre o teléfono"
                  emptyText="Sin leads con ese criterio"
                  value={field.value}
                  onChange={(value) => {
                    field.onChange(value)
                    void form.trigger('propertyId')
                  }}
                  options={leadOptions}
                  search={leadSearch}
                  onSearchChange={setLeadSearch}
                  loading={leads.isFetching}
                  clearable
                />
              )}
            />
          </FormField>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <FormField label="Categoría">
            <Controller
              control={form.control}
              name="problemCategory"
              render={({ field }) => (
                <Select
                  value={field.value ?? NONE}
                  onValueChange={(v) =>
                    field.onChange(
                      v === NONE ? null : (v as (typeof ESCALATION_CATEGORIES)[number]),
                    )
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>Sin categoría</SelectItem>
                    {ESCALATION_CATEGORIES.map((c) => (
                      <SelectItem key={c} value={c}>
                        {ESCALATION_CATEGORY_LABELS[c]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          <FormField label="Prioridad">
            <Controller
              control={form.control}
              name="priority"
              render={({ field }) => (
                <Select
                  value={field.value}
                  onValueChange={(v) => field.onChange(v as (typeof ESCALATION_PRIORITIES)[number])}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(['normal', 'high', 'critical'] as const).map((p) => (
                      <SelectItem key={p} value={p}>
                        {ESCALATION_PRIORITY_LABELS[p]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
        </div>
        <FormField label="¿Qué pasó?" error={errors.reason?.message}>
          <Input
            placeholder="Ej.: Fuga de agua en el baño principal"
            maxLength={500}
            {...form.register('reason')}
          />
        </FormField>
        <FormField label="Detalle (opcional)" error={errors.reasonDetail?.message}>
          <Textarea
            rows={3}
            placeholder="Desde cuándo ocurre, qué se ha intentado, horarios para visitar…"
            {...form.register('reasonDetail')}
          />
        </FormField>
        <FormField label="Quién reporta (opcional)" error={errors.reporterName?.message}>
          <Input
            autoComplete="name"
            placeholder="Nombre del inquilino o propietario"
            {...form.register('reporterName')}
          />
        </FormField>

        <div className="grid gap-2">
          <p className="font-medium text-sm">Fotos o documentos (opcional)</p>
          <FileDropzone
            accept={ESCALATION_ATTACHMENT_MIME_TYPES}
            maxBytes={ESCALATION_ATTACHMENT_MAX_BYTES}
            multiple
            disabled={submitting || files.length >= NEW_ESCALATION_MAX_FILES}
            onFiles={addFiles}
            onReject={(msg) => toast.error(msg)}
            title="Arrastra fotos del problema o haz clic para elegirlas"
            hint={`JPG, PNG, WEBP o PDF · máximo 10 MB cada uno · hasta ${NEW_ESCALATION_MAX_FILES}`}
            className="py-5"
          />
          {files.length > 0 && (
            <ul
              className="grid grid-cols-3 gap-2 sm:grid-cols-5"
              aria-label="Archivos para adjuntar"
            >
              {files.map((f) => (
                <li
                  key={f.id}
                  className="group relative overflow-hidden rounded-lg border bg-muted/40"
                >
                  {f.preview ? (
                    <img src={f.preview} alt="" className="aspect-square w-full object-cover" />
                  ) : (
                    <span className="flex aspect-square w-full flex-col items-center justify-center gap-1 p-1 text-muted-foreground">
                      <FileText className="size-6" aria-hidden="true" />
                      <span className="w-full truncate text-center text-[0.65rem]">
                        {f.file.name}
                      </span>
                    </span>
                  )}
                  <span className="absolute inset-x-0 bottom-0 truncate bg-black/55 px-1.5 py-0.5 text-[0.65rem] text-white">
                    {formatBytes(f.file.size)}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (f.preview) URL.revokeObjectURL(f.preview)
                      setFiles((prev) => prev.filter((x) => x.id !== f.id))
                    }}
                    disabled={submitting}
                    aria-label={`Quitar ${f.file.name}`}
                    className="absolute top-1 right-1 flex size-6 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                  >
                    <X className="size-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </form>
    </ResponsiveDialog>
  )
}
