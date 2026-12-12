import type { AiPrice, AiProvider } from '@inmobiliaria/contracts'
import { type FormEvent, useEffect, useState } from 'react'
import { ResponsiveDialog } from '@/components/shared/responsive-dialog'
import { Button } from '@/components/ui/button'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { useSavePrice } from './api'

type Field = 'inputPerMTok' | 'cachedInputPerMTok' | 'outputPerMTok'
const FIELDS: { key: Field; label: string; hint: string }[] = [
  { key: 'inputPerMTok', label: 'Entrada', hint: 'Lo que le enviamos al modelo' },
  { key: 'cachedInputPerMTok', label: 'Entrada en caché', hint: 'Vacío = igual que la entrada' },
  { key: 'outputPerMTok', label: 'Salida', hint: 'Lo que responde (incluye razonamiento)' },
]

const toText = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n))
const toNumber = (s: string) => {
  const v = s.trim().replace(',', '.')
  return v === '' ? null : Number(v)
}

/** Editar el precio de un modelo (USD por millón de tokens), con la fuente oficial. */
export function PriceDialog({
  open,
  onOpenChange,
  provider,
  model,
  price,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  provider: AiProvider
  model: string
  price: AiPrice | null
}) {
  const [values, setValues] = useState<Record<Field, string>>({
    inputPerMTok: '',
    cachedInputPerMTok: '',
    outputPerMTok: '',
  })
  const [source, setSource] = useState('')
  const [error, setError] = useState<string | null>(null)
  const save = useSavePrice()
  useEffect(() => {
    if (!open) return
    setValues({
      inputPerMTok: toText(price?.inputPerMTok),
      cachedInputPerMTok: toText(price?.cachedInputPerMTok),
      outputPerMTok: toText(price?.outputPerMTok),
    })
    setSource('')
    setError(null)
  }, [open, price])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const nums = Object.fromEntries(FIELDS.map((f) => [f.key, toNumber(values[f.key])])) as Record<
      Field,
      number | null
    >
    if (Object.values(nums).some((n) => n !== null && (!Number.isFinite(n) || n < 0))) {
      setError('Usa números positivos, por ejemplo 0,30')
      return
    }
    save.mutate(
      { provider, model, ...nums, ...(source.trim() ? { sourceUrl: source.trim() } : {}) },
      {
        onSuccess: () => onOpenChange(false),
        onError: (err) => setError(err.message),
      },
    )
  }

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Precio de ${model}`}
      description="Dólares por cada millón de tokens, como lo publica el proveedor. Con esto se calcula el gasto."
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={save.isPending}>
            Cancelar
          </Button>
          <Button type="submit" form="ai-price-form" loading={save.isPending}>
            Guardar precio
          </Button>
        </>
      }
    >
      <form id="ai-price-form" onSubmit={submit} className="grid gap-4" noValidate>
        <div className="grid gap-4 sm:grid-cols-3">
          {FIELDS.map((f) => (
            <FormField key={f.key} label={`${f.label} (US$)`} description={f.hint}>
              <Input
                inputMode="decimal"
                value={values[f.key]}
                onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
                placeholder="0,00"
              />
            </FormField>
          ))}
        </div>
        <FormField label="Fuente (opcional)" description="Página oficial de precios, con https://">
          <Input
            type="url"
            value={source}
            onChange={(e) => setSource(e.target.value)}
            placeholder="https://…"
          />
        </FormField>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
      </form>
    </ResponsiveDialog>
  )
}
