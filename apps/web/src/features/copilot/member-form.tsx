import { normalizePhone } from '@inmobiliaria/contracts'
import { UserPlus } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { PhoneInput } from '@/components/shared/phone-input'
import { Button } from '@/components/ui/button'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { useCreateMember } from './api'
import { ImagePermissions } from './image-permissions'
import type { ImagePermission } from './images-api'
import { LevelSelect, type MemberLevel } from './level-select'

export interface MemberDraft {
  name?: string | null
  phone?: string | null
  lid?: string | null
  userId?: string | null
  /** Nombre que la persona puso en WhatsApp: no se usa como nombre (no verificado). */
  unverifiedName?: string | null
}

/**
 * Agregar una persona autorizada: nombre, celular, nivel y sus permisos de imágenes. Por defecto «Solo consultar»: los
 * cambios se dan a propósito. Al autorizar a quien escribió, el admin escribe el nombre
 * REAL (el de WhatsApp no está verificado) y la persona queda «Falta conectar» hasta canjear un
 * código desde su WhatsApp (su identificador oculto no se copia).
 */
export function MemberForm({ initial, onDone }: { initial?: MemberDraft; onDone: () => void }) {
  const [name, setName] = useState(initial?.name ?? '')
  const [phone, setPhone] = useState(initial?.phone ?? '')
  const [level, setLevel] = useState<MemberLevel>('query')
  // Permisos de imágenes, apagados por defecto (se dan a propósito, como los cambios).
  const [images, setImages] = useState<Record<ImagePermission, boolean>>({
    canImages: false,
    canAnalyze: false,
  })
  const [error, setError] = useState<string | null>(null)
  const create = useCreateMember()
  const lid = initial?.lid ?? null

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (name.trim().length < 2) return setError('Escribe el nombre de la persona')
    if (!lid && !normalizePhone(phone)) {
      return setError('Escribe un celular válido, por ejemplo +57 300 123 4567')
    }
    setError(null)
    create.mutate(
      {
        name: name.trim(),
        phone: phone || null,
        lid,
        canEdit: level === 'edit',
        ...images,
        userId: initial?.userId ?? null,
      },
      { onSuccess: onDone, onError: (err) => setError(err.message) },
    )
  }

  return (
    <form onSubmit={submit} noValidate className="grid gap-3 rounded-xl border p-3">
      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_14rem] md:items-start">
        <FormField
          label="Nombre"
          description={
            initial?.unverifiedName
              ? `En WhatsApp se presenta como «${initial.unverifiedName}» (no verificado): escribe su nombre real.`
              : undefined
          }
        >
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Laura, gerencia…"
            maxLength={80}
            autoComplete="off"
          />
        </FormField>
        <FormField
          label="Celular de WhatsApp"
          error={error ?? undefined}
          description={
            lid && !phone
              ? 'Su número está oculto: al autorizarla, conéctala con «Conectar WhatsApp».'
              : undefined
          }
        >
          <PhoneInput value={phone} onChange={setPhone} aria-label="Celular de WhatsApp" />
        </FormField>
        <FormField label="Puede">
          <LevelSelect value={level} onChange={setLevel} />
        </FormField>
      </div>
      <fieldset className="grid min-w-0 gap-1.5">
        <legend className="mb-1.5 font-medium text-sm">Imágenes con IA</legend>
        <ImagePermissions
          value={images}
          canEdit={level === 'edit'}
          onChange={(key, v) => setImages((d) => ({ ...d, [key]: v }))}
        />
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" loading={create.isPending}>
          <UserPlus aria-hidden="true" />
          Autorizar
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancelar
        </Button>
      </div>
    </form>
  )
}
