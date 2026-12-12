import { zodResolver } from '@hookform/resolvers/zod'
import type { GeoPlace, PropertyCreateInput, PropertyDetail } from '@inmobiliaria/contracts'
import { useBlocker, useNavigate } from '@tanstack/react-router'
import { useMemo, useState } from 'react'
import { type FieldPath, useForm, useWatch } from 'react-hook-form'
import { isApiError } from '@/lib/api-client'
import { toast } from '@/lib/toast'
import { propertyCompleteness } from '../../completeness'
import type { normalizeExtraction } from '../../extract'
import {
  diffForUpdate,
  EMPTY_PROPERTY_FORM,
  type PropertyFormValues,
  propertyFormSchema,
  toCreateInput,
  toFormValues,
} from '../../form-schema'
import { useCreateProperty, useUpdateProperty } from '../../mutations'

/**
 * Estado del formulario de propiedad: react-hook-form con el contrato, aviso de cambios sin
 * guardar, completitud de la ficha, extracción con IA, envío (crear o PATCH con solo lo
 * cambiado) y autocompletado de la dirección desde el mapa.
 */
export function usePropertyForm(property?: PropertyDetail) {
  const navigate = useNavigate()
  const editing = !!property
  const initial = useMemo(
    () => (property ? toFormValues(property) : EMPTY_PROPERTY_FORM),
    [property],
  )
  const form = useForm<PropertyFormValues, unknown, PropertyCreateInput>({
    resolver: zodResolver(propertyFormSchema),
    defaultValues: initial,
    mode: 'onTouched',
  })
  const { isSubmitting, isDirty, isSubmitSuccessful } = form.formState
  const create = useCreateProperty()
  const update = useUpdateProperty(property?.id ?? '', { silent: true })
  const [extractOpen, setExtractOpen] = useState(false)
  const [uploading, setUploading] = useState(false)

  useBlocker({
    shouldBlockFn: () => !window.confirm('Tienes cambios sin guardar. ¿Salir de todos modos?'),
    disabled: !isDirty || isSubmitting || isSubmitSuccessful,
    enableBeforeUnload: () => isDirty && !isSubmitSuccessful,
  })

  const watched = useWatch({ control: form.control })
  const operationType = watched.operationType ?? 'sale'
  const sale = operationType === 'sale' || !!watched.isForSale
  const rent = operationType === 'rent' || !!watched.isForRent
  const completeness = propertyCompleteness({
    title: watched.title ?? '',
    price: typeof watched.price === 'number' ? watched.price : 0,
    rentPrice: typeof watched.rentPrice === 'number' ? watched.rentPrice : null,
    operationType,
    isForRent: !!watched.isForRent,
    zone: typeof watched.zone === 'string' ? watched.zone : null,
    images: (watched.images ?? []).filter((x): x is string => typeof x === 'string'),
    ownerId: typeof watched.ownerId === 'string' ? watched.ownerId : null,
  })

  const applyExtraction = (data: ReturnType<typeof normalizeExtraction>) => {
    const filled: string[] = []
    for (const [key, value] of Object.entries(data)) {
      form.setValue(key as FieldPath<PropertyFormValues>, value as never, {
        shouldDirty: true,
        shouldValidate: form.formState.touchedFields[key as keyof PropertyFormValues] !== undefined,
      })
      filled.push(key)
    }
    if (filled.length === 0) {
      toast.warning('No se detectaron datos en el texto', {
        description: 'Agrega más detalles e inténtalo de nuevo.',
      })
    } else {
      toast.success(`Se completaron ${filled.length} campos`, {
        description: 'Revisa la información antes de guardar.',
      })
    }
  }

  const onSubmit = form.handleSubmit(
    async (values) => {
      const input = toCreateInput(values)
      try {
        if (!property) {
          const created = await create.mutateAsync(input)
          void navigate({ to: '/properties/$id', params: { id: created.id } })
          return
        }
        const before = toCreateInput(propertyFormSchema.parse(initial))
        const patch = diffForUpdate(before, input)
        if (Object.keys(patch).length === 0) {
          toast.info('No hay cambios para guardar')
          void navigate({ to: '/properties/$id', params: { id: property.id } })
          return
        }
        await update.mutateAsync(patch)
        toast.success('Cambios guardados')
        void navigate({ to: '/properties/$id', params: { id: property.id } })
      } catch (e) {
        if (isApiError(e) && e.code === 'PLAN_LIMIT') {
          toast.error('Alcanzaste el límite de propiedades de tu plan', {
            description: 'Mejora tu plan en Facturación para registrar más inmuebles.',
          })
        } else if (isApiError(e) && e.code === 'CONFLICT' && /c[oó]digo/i.test(e.message)) {
          form.setError('propertyCode', { message: e.message })
        } else if (isApiError(e) && Array.isArray(e.details)) {
          for (const issue of e.details as { path?: unknown[]; message?: string }[]) {
            const key = issue.path?.[0]
            if (typeof key === 'string' && issue.message) {
              form.setError(key as FieldPath<PropertyFormValues>, { message: issue.message })
            }
          }
          toast.error(e.message)
        } else {
          toast.error(isApiError(e) ? e.message : 'No se pudo guardar la propiedad')
        }
      }
    },
    () => {
      toast.error('Revisa los campos marcados')
      const first = document.querySelector<HTMLElement>('[aria-invalid="true"]')
      first?.focus({ preventScroll: false })
    },
  )

  const busy = isSubmitting || uploading
  const lat = typeof watched.latitude === 'number' ? watched.latitude : null
  const lng = typeof watched.longitude === 'number' ? watched.longitude : null

  /**
   * Resultado del buscador/pin → solo los campos de dirección que están vacíos (nunca pisa lo
   * escrito, aunque luego se mueva el pin). Una dirección ubicada por cruce se guarda tal
   * como la escribió el usuario ("Calle 7 #3A-2 a 3A-104"); el centro del municipio no trae calle.
   */
  const fillEmptyAddress = (place: GeoPlace, typed?: string) => {
    const empty = (v: unknown) => typeof v !== 'string' || v.trim() === ''
    const street =
      place.precision === 'ciudad'
        ? null
        : place.precision === 'cruce' || place.precision === 'via'
          ? place.name || typed || null
          : place.street
            ? `${place.street}${place.houseNumber ? ` ${place.houseNumber}` : ''}`
            : null
    const values = form.getValues()
    const fill = (key: 'address' | 'zone' | 'city' | 'state', v: string | null) => {
      if (v && empty(values[key]))
        form.setValue(key, v, { shouldDirty: true, shouldValidate: true })
    }
    fill('address', street)
    fill('zone', place.neighbourhood)
    fill('city', place.city)
    fill('state', place.state)
  }

  return {
    navigate,
    editing,
    form,
    isSubmitting,
    uploading,
    setUploading,
    extractOpen,
    setExtractOpen,
    watched,
    sale,
    rent,
    completeness,
    applyExtraction,
    onSubmit,
    busy,
    lat,
    lng,
    fillEmptyAddress,
  }
}
