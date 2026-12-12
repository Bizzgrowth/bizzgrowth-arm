import { zodResolver } from '@hookform/resolvers/zod'
import {
  type ExcludedContact,
  excludedContactSchema,
  normalizePhone,
  type Paginated,
} from '@inmobiliaria/contracts'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Undo2, UserX, X } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { useState } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { z } from 'zod'
import { formatPhone, formatRelative } from '@/components/shared/formatters'
import { PhoneField } from '@/components/shared/phone-field'
import { QueryErrorState } from '@/components/shared/query-error-state'
import { RowActionsMenu } from '@/components/shared/row-actions-menu'
import type { SectionProps } from '@/components/shared/sectioned-page'
import { ActionContextMenu, tidyEntries } from '@/components/ui/action-menu'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DataToolbar } from '@/components/ui/data-toolbar'
import { EmptyState } from '@/components/ui/empty-state'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { SettingsSection, TabSkeleton } from '@/features/settings/components/settings-section'
import { settingsKeys } from '@/features/settings/keys'
import { excludedQuery } from '@/features/settings/queries'
import { api, isApiError } from '@/lib/api-client'
import { toast } from '@/lib/toast'
import { listItem, spring } from '@/motion/presets'

/** Por qué está excluido (revocó por chat o datos suprimidos: solo queda la huella). */
const SOURCE_LABEL: Record<ExcludedContact['source'], string> = {
  manual: 'A mano',
  revocation: 'Revocatoria',
  suppression: 'Supresión',
  // Pidió "no me escriban más" (sin mensajes proactivos; sí se le responde).
  opt_out: 'No escribirle',
}

const contactLabel = (c: ExcludedContact) =>
  c.phone
    ? formatPhone(c.phone)
    : c.source === 'suppression'
      ? 'Contacto suprimido (solo huella)'
      : 'Cuenta de Instagram o Messenger'

const formSchema = z.object({
  phone: z
    .string()
    .trim()
    .min(1, 'El teléfono es obligatorio')
    .refine((v) => normalizePhone(v) !== null, 'Número de teléfono inválido'),
  name: z.string().trim().max(120, 'Máximo 120 caracteres'),
  reason: z.string().trim().max(500, 'Máximo 500 caracteres'),
})
type FormValues = z.infer<typeof formSchema>

export default function ExcludedTab({ canManage }: SectionProps) {
  const qc = useQueryClient()
  const [search, setSearch] = useState('')
  const query = useQuery({ ...excludedQuery(search), placeholderData: keepPreviousData })

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { phone: '', name: '', reason: '' },
  })
  const { errors } = form.formState

  const add = useMutation({
    mutationFn: (v: FormValues) =>
      api.post(
        '/v1/excluded-contacts',
        { phone: normalizePhone(v.phone), name: v.name || null, reason: v.reason || null },
        { schema: excludedContactSchema },
      ),
    meta: { silentError: true },
    onSuccess: (c) => {
      qc.setQueryData<Paginated<ExcludedContact>>(excludedQuery('').queryKey, (p) =>
        p ? { ...p, items: [c, ...p.items], total: p.total + 1 } : p,
      )
      void qc.invalidateQueries({ queryKey: settingsKeys.excluded.all, refetchType: 'none' })
      toast.success(`${formatPhone(c.phone)} quedó excluido: el Empleado IA no le responderá`)
      form.reset()
    },
    onError: (e) => {
      if (isApiError(e) && (e.code === 'CONFLICT' || e.status === 409)) {
        form.setError('phone', { message: 'Ese contacto ya está excluido' })
        return
      }
      toast.error(e instanceof Error ? e.message : 'No se pudo excluir el contacto')
    },
  })

  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/v1/excluded-contacts/${id}`),
    onMutate: async (id) => {
      const k = excludedQuery(search).queryKey
      await qc.cancelQueries({ queryKey: k })
      const previous = qc.getQueryData<Paginated<ExcludedContact>>(k)
      qc.setQueryData<Paginated<ExcludedContact>>(k, (p) =>
        p ? { ...p, items: p.items.filter((c) => c.id !== id), total: p.total - 1 } : p,
      )
      return { previous, k }
    },
    onError: (_e, _id, ctx) => {
      if (ctx?.previous) qc.setQueryData(ctx.k, ctx.previous)
    },
    onSuccess: () => toast.success('Contacto reincluido: el Empleado IA volverá a responderle'),
    onSettled: () => void qc.invalidateQueries({ queryKey: settingsKeys.excluded.all }),
  })

  return (
    <div className="grid gap-6">
      {canManage && (
        <SettingsSection
          title="Excluir un número"
          description="El Empleado IA no responderá a estos números: familiares, proveedores, el propio equipo o spam."
        >
          <form
            noValidate
            onSubmit={form.handleSubmit((v) => add.mutate(v))}
            className="grid items-start gap-4 md:grid-cols-[1fr_1fr_1.4fr_auto]"
          >
            <FormField label="Teléfono" error={errors.phone?.message}>
              <Controller
                control={form.control}
                name="phone"
                render={({ field }) => (
                  <PhoneField value={field.value} onChange={field.onChange} onBlur={field.onBlur} />
                )}
              />
            </FormField>
            <FormField label="Nombre (opcional)" error={errors.name?.message}>
              <Input placeholder="Proveedor de aseo" {...form.register('name')} />
            </FormField>
            <FormField label="Motivo (opcional)" error={errors.reason?.message}>
              <Input placeholder="No es cliente" {...form.register('reason')} />
            </FormField>
            <Button type="submit" className="md:mt-6" loading={add.isPending}>
              <Plus />
              Excluir
            </Button>
          </form>
        </SettingsSection>
      )}

      <SettingsSection
        title="Números excluidos"
        description={
          query.data
            ? `${query.data.total} número${query.data.total === 1 ? '' : 's'} excluido${query.data.total === 1 ? '' : 's'}`
            : undefined
        }
        readOnly={!canManage}
      >
        <div className="grid gap-4">
          <DataToolbar
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder="Buscar por número o nombre…"
          />
          {query.isPending ? (
            <TabSkeleton rows={3} bare />
          ) : query.isError ? (
            <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
          ) : query.data.items.length === 0 ? (
            <EmptyState
              titleAs="h4"
              icon={UserX}
              title={search ? 'Sin resultados' : 'No hay contactos excluidos'}
              description={
                search
                  ? 'Ningún número coincide con tu búsqueda.'
                  : 'El Empleado IA responde a todos los números que le escriben.'
              }
              actions={
                search ? (
                  <Button variant="outline" onClick={() => setSearch('')}>
                    <X />
                    Limpiar búsqueda
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <ul className="grid gap-2" aria-label="Contactos excluidos">
              <AnimatePresence initial={false}>
                {query.data.items.map((c) => {
                  const entries = tidyEntries([
                    canManage && {
                      type: 'item',
                      id: 'reinclude',
                      icon: <Undo2 />,
                      label: 'Reincluir',
                      disabled: remove.isPending,
                      onSelect: () => remove.mutate(c.id),
                    },
                  ])
                  return (
                    <ActionContextMenu key={c.id} entries={entries}>
                      <m.li
                        layout
                        variants={listItem}
                        initial="hidden"
                        animate="visible"
                        exit="exit"
                        transition={spring.layout}
                        className="flex items-center gap-3 rounded-xl border p-3"
                      >
                        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                          <UserX className="size-4" aria-hidden="true" />
                        </span>
                        <div className="grid min-w-0 flex-1 gap-0.5">
                          <p className="font-medium text-sm tabular-nums">
                            {contactLabel(c)}
                            {c.name && (
                              <span className="font-normal text-muted-foreground"> · {c.name}</span>
                            )}
                          </p>
                          <p className="flex min-w-0 items-center gap-1.5 text-muted-foreground text-xs">
                            {c.source !== 'manual' && (
                              <Badge
                                variant={c.source === 'suppression' ? 'secondary' : 'warning'}
                                className="h-5 px-1.5 text-[0.6875rem]"
                              >
                                {SOURCE_LABEL[c.source]}
                              </Badge>
                            )}
                            <span className="truncate">
                              {c.reason ? `${c.reason} · ` : ''}desde {formatRelative(c.createdAt)}
                            </span>
                          </p>
                        </div>
                        <RowActionsMenu
                          entries={entries}
                          label={`Acciones de ${contactLabel(c)}`}
                        />
                      </m.li>
                    </ActionContextMenu>
                  )
                })}
              </AnimatePresence>
            </ul>
          )}
        </div>
      </SettingsSection>
    </div>
  )
}
