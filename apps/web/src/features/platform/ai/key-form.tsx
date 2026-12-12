import type { AiProvider } from '@inmobiliaria/contracts'
import { KeyRound } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { Button } from '@/components/ui/button'
import { FormField } from '@/components/ui/form-field'
import { PasswordInput } from '@/components/ui/password-input'
import { ApiError } from '@/lib/api-client'
import { toast } from '@/lib/toast'
import { useSetProviderKey } from './api'

/**
 * Conectar o cambiar la clave de un proveedor: la API la valida EN VIVO (lista los modelos con
 * ella) antes de guardarla; si el proveedor la rechaza no se guarda y se dice por qué. La clave
 * nunca vuelve a mostrarse: solo sus últimos 4 caracteres.
 */
export function KeyForm({
  provider,
  label,
  replacing,
  onDone,
}: {
  provider: AiProvider
  label: string
  replacing: boolean
  onDone: () => void
}) {
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)
  const save = useSetProviderKey(provider)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    const apiKey = value.trim()
    if (apiKey.length < 8) {
      setError('Pega la clave completa de la API')
      return
    }
    save.mutate(apiKey, {
      onSuccess: (r) => {
        setValue('')
        toast.success(`${label} conectado: ${r.models.models.length} modelos disponibles`)
        onDone()
      },
      onError: (err) => setError(err instanceof ApiError ? err.message : 'No se pudo validar'),
    })
  }

  return (
    <form onSubmit={submit} className="grid gap-3" noValidate>
      <FormField
        label={replacing ? 'Clave nueva' : 'Clave de la API'}
        error={error ?? undefined}
        description="Se comprueba con el proveedor antes de guardarla y se guarda cifrada."
      >
        <PasswordInput
          value={value}
          onChange={(e) => setValue(e.target.value)}
          autoComplete="off"
          spellCheck={false}
          placeholder="Pega aquí la clave"
          leading={<KeyRound className="size-4" aria-hidden="true" />}
        />
      </FormField>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" loading={save.isPending}>
          {replacing ? 'Validar y cambiar' : 'Conectar y validar'}
        </Button>
        {replacing && (
          <Button type="button" variant="ghost" onClick={onDone} disabled={save.isPending}>
            Cancelar
          </Button>
        )}
      </div>
    </form>
  )
}
