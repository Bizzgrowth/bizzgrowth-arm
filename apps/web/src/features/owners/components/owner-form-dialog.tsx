import type { OwnerCreateInput, OwnerDetail, OwnerUpdateInput } from '@inmobiliaria/contracts'
import { useId } from 'react'
import { ResponsiveDialog } from '@/components/shared/responsive-dialog'
import { Button } from '@/components/ui/button'
import { isApiError } from '@/lib/api-client'
import { toast } from '@/lib/toast'
import { useCreateOwner, useUpdateOwner } from '../mutations'
import { type OwnerForm, OwnerFormFields } from './owner-form'

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Solo los campos que cambiaron respecto al propietario guardado (PATCH parcial). */
export function ownerPatch(owner: OwnerDetail, v: OwnerCreateInput): OwnerUpdateInput {
  const patch: OwnerUpdateInput = {}
  if (v.name !== owner.name) patch.name = v.name
  if (v.phone !== owner.phone) patch.phone = v.phone
  if ((v.email ?? null) !== owner.email) patch.email = v.email ?? null
  if (!sameJson(v.contactPhones, owner.contactPhones)) patch.contactPhones = v.contactPhones
  if (!sameJson([...v.contactPreference].sort(), [...owner.contactPreference].sort())) {
    patch.contactPreference = v.contactPreference
  }
  if ((v.availabilityNotes ?? null) !== owner.availabilityNotes) {
    patch.availabilityNotes = v.availabilityNotes ?? null
  }
  if (v.requiresVisitApproval !== owner.requiresVisitApproval) {
    patch.requiresVisitApproval = v.requiresVisitApproval
  }
  return patch
}

function handleError(e: unknown, form: OwnerForm) {
  if (isApiError(e) && (e.code === 'CONFLICT' || e.status === 409)) {
    form.setError('phone', { message: 'Ya existe un propietario con este teléfono' })
    form.setFocus('phone')
    return
  }
  toast.error(isApiError(e) ? e.message : 'No se pudo guardar el propietario')
}

/** Crear o editar un propietario en un diálogo (drawer en móvil). */
export function OwnerFormDialog({
  open,
  onOpenChange,
  owner,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Si llega, se edita; si no, se crea. */
  owner?: OwnerDetail
  onSaved?: (owner: OwnerDetail) => void
}) {
  const formId = useId()
  const create = useCreateOwner()
  const update = useUpdateOwner(owner?.id ?? '')
  const pending = create.isPending || update.isPending

  const submit = async (values: OwnerCreateInput, form: OwnerForm) => {
    try {
      if (owner) {
        const patch = ownerPatch(owner, values)
        if (Object.keys(patch).length === 0) {
          onOpenChange(false)
          return
        }
        onSaved?.(await update.mutateAsync(patch))
      } else {
        onSaved?.(await create.mutateAsync(values))
      }
      onOpenChange(false)
    } catch (e) {
      handleError(e, form)
    }
  }

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={(o) => !pending && onOpenChange(o)}
      dirty="auto"
      title={owner ? 'Editar propietario' : 'Nuevo propietario'}
      description={
        owner
          ? 'Actualiza los datos de contacto y las preferencias.'
          : 'Registra al dueño del inmueble y cómo prefiere que lo contacten.'
      }
      className="sm:max-w-2xl"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} loading={pending}>
            {owner ? 'Guardar cambios' : 'Crear propietario'}
          </Button>
        </>
      }
    >
      {open && (
        <OwnerFormFields
          key={owner?.id ?? 'new'}
          owner={owner}
          formId={formId}
          onSubmit={submit}
          disabled={pending}
        />
      )}
    </ResponsiveDialog>
  )
}
