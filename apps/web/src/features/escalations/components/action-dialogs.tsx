import { zodResolver } from '@hookform/resolvers/zod'
import { escalationNoteSchema, escalationResolveSchema } from '@inmobiliaria/contracts'
import { EmployeeIaIcon } from '@/components/shared/employee-ia-icon'
import 'lucide-react'
import { useEffect } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { FormField } from '@/components/ui/form-field'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'

const resolveFormSchema = escalationResolveSchema
  .pick({ resolutionNotes: true })
  .extend({ reactivateBot: z.boolean() })
type ResolveForm = z.infer<typeof resolveFormSchema>

/** Marcar como resuelta: nota opcional + opción de devolver la conversación al Empleado IA. */
export function ResolveDialog({
  open,
  onOpenChange,
  botPaused,
  hasConversation,
  loading,
  onSubmit,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  botPaused: boolean
  hasConversation: boolean
  loading: boolean
  onSubmit: (values: ResolveForm) => void
}) {
  const form = useForm<ResolveForm>({
    resolver: zodResolver(resolveFormSchema),
    defaultValues: { resolutionNotes: '', reactivateBot: botPaused },
  })
  useEffect(() => {
    if (open) form.reset({ resolutionNotes: '', reactivateBot: botPaused })
  }, [open, botPaused, form])

  return (
    <Dialog open={open} onOpenChange={onOpenChange} dirty={form.formState.isDirty}>
      <DialogContent>
        <form onSubmit={form.handleSubmit(onSubmit)} className="grid gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>Marcar como resuelta</DialogTitle>
            <DialogDescription>
              La escalación se cierra y el chat deja de aparecer como escalado. Si quieres, cuenta
              cómo se resolvió: queda en el historial.
            </DialogDescription>
          </DialogHeader>
          <FormField label="Nota (opcional)" error={form.formState.errors.resolutionNotes?.message}>
            <Textarea
              rows={4}
              placeholder="Ej.: Se envió al plomero y el cliente confirmó que quedó solucionado."
              {...form.register('resolutionNotes')}
            />
          </FormField>
          {hasConversation && (
            <Controller
              control={form.control}
              name="reactivateBot"
              render={({ field }) => (
                <div className="flex items-start gap-3 rounded-xl border bg-muted/40 p-3">
                  <Checkbox
                    id="reactivate-bot"
                    checked={field.value}
                    onCheckedChange={(v) => field.onChange(v === true)}
                    className="mt-0.5"
                  />
                  <div className="grid gap-0.5">
                    <Label htmlFor="reactivate-bot" className="flex items-center gap-1.5">
                      <EmployeeIaIcon className="size-4 text-primary" aria-hidden="true" />
                      Reactivar el Empleado IA para este cliente
                    </Label>
                    <p className="text-muted-foreground text-xs">
                      {botPaused
                        ? 'El Empleado IA está en pausa en esta conversación; volverá a responder.'
                        : 'El Empleado IA ya está activo en esta conversación.'}
                    </p>
                  </div>
                </div>
              )}
            />
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" loading={loading}>
              Marcar como resuelta
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Diálogo de texto único (cerrar con nota, reabrir con motivo). */
export function NoteDialog({
  open,
  onOpenChange,
  title,
  description,
  label,
  placeholder,
  submitLabel,
  destructive = false,
  loading,
  onSubmit,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  label: string
  placeholder: string
  submitLabel: string
  destructive?: boolean
  loading: boolean
  onSubmit: (text: string) => void
}) {
  const form = useForm<{ note: string }>({
    resolver: zodResolver(escalationNoteSchema),
    defaultValues: { note: '' },
  })
  useEffect(() => {
    if (open) form.reset({ note: '' })
  }, [open, form])

  return (
    <Dialog open={open} onOpenChange={onOpenChange} dirty={form.formState.isDirty}>
      <DialogContent>
        <form
          onSubmit={form.handleSubmit((v) => onSubmit(v.note))}
          className="grid gap-4"
          noValidate
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <FormField label={label} error={form.formState.errors.note?.message}>
            <Textarea rows={3} placeholder={placeholder} {...form.register('note')} />
          </FormField>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button
              type="submit"
              variant={destructive ? 'destructive' : 'default'}
              loading={loading}
            >
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
