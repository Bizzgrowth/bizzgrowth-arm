import { useMutation } from '@tanstack/react-query'
import { AlertCircle, Sparkles } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { ResponsiveDialog } from '@/components/shared/responsive-dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { isApiError } from '@/lib/api-client'
import { extractPropertyFromText, type normalizeExtraction } from '../extract'

type Extracted = ReturnType<typeof normalizeExtraction>

/** Mensaje útil según el error (IA sin configurar, endpoint inexistente, texto pobre…). */
export function extractionErrorMessage(e: unknown): string {
  if (!isApiError(e)) return 'No se pudo extraer la información. Intenta de nuevo.'
  if (e.code === 'INTEGRATION_NOT_CONFIGURED' || e.status === 503)
    return 'La IA no está configurada en este servidor. Llena los campos manualmente.'
  if (e.status === 429) return 'Demasiadas solicitudes a la IA. Espera unos segundos.'
  return e.message
}

const EXAMPLE =
  'Vendo apartamento en Laureles, Medellín. 3 habitaciones, 2 baños, 1 parqueadero, 92 m², estrato 5. Balcón, ascensor y portería 24 h. Precio $560.000.000, administración $380.000.'

/**
 * "Extraer datos con IA": el usuario pega la descripción (WhatsApp, portal…) y se completan
 * los campos detectados. Si la IA no está configurada se informa sin romper el formulario.
 */
export function ExtractDialog({
  open,
  onOpenChange,
  onExtracted,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onExtracted: (data: Extracted) => void
}) {
  const id = useId()
  const [text, setText] = useState('')
  const extract = useMutation({
    mutationFn: extractPropertyFromText,
    meta: { silentError: true },
  })
  // biome-ignore lint/correctness/useExhaustiveDependencies: solo al abrir
  useEffect(() => {
    if (open) extract.reset()
  }, [open])

  const tooShort = text.trim().length < 20

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={(o) => !extract.isPending && onOpenChange(o)}
      title={
        <span className="flex items-center gap-2">
          <Sparkles className="size-5 text-gold" aria-hidden="true" />
          Extraer datos con IA
        </span>
      }
      description="Pega la descripción del inmueble y completaremos la ficha. Revisa los datos antes de guardar."
      className="sm:max-w-xl"
      footer={
        <>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={extract.isPending}
          >
            Cancelar
          </Button>
          <Button
            variant="gold"
            loading={extract.isPending}
            disabled={tooShort}
            onClick={() =>
              extract.mutate(text, {
                onSuccess: (data) => {
                  onExtracted(data)
                  onOpenChange(false)
                  setText('')
                },
              })
            }
          >
            {!extract.isPending && <Sparkles />}
            {extract.isPending ? 'Analizando…' : 'Extraer datos'}
          </Button>
        </>
      }
    >
      <div className="grid gap-2">
        <Label htmlFor={id}>Descripción del inmueble</Label>
        <Textarea
          id={id}
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={7}
          maxLength={10_000}
          placeholder={EXAMPLE}
          className="min-h-40"
          disabled={extract.isPending}
        />
        <div className="flex items-center justify-between text-muted-foreground text-xs">
          <button
            type="button"
            className="underline-offset-2 hover:text-foreground hover:underline"
            onClick={() => setText(EXAMPLE)}
          >
            Usar un ejemplo
          </button>
          <span className="tabular-nums">{text.length}/10.000</span>
        </div>
        {extract.isError && (
          <p
            role="alert"
            className="flex items-start gap-2 rounded-lg bg-destructive/8 p-3 text-destructive text-sm"
          >
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            {extractionErrorMessage(extract.error)}
          </p>
        )}
      </div>
    </ResponsiveDialog>
  )
}
