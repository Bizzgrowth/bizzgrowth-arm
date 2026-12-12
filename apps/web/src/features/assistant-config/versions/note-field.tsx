import { ASSISTANT_NOTE_MAX, ASSISTANT_NOTE_MIN } from '@inmobiliaria/contracts'
import { FormField } from '@/components/ui/form-field'
import { Textarea } from '@/components/ui/textarea'

/** Nota obligatoria de una publicación (3–300 caracteres): queda en el historial. */
export function NoteField({
  value,
  onChange,
  error,
}: {
  value: string
  onChange: (v: string) => void
  error?: string
}) {
  return (
    <FormField
      label="Nota de la versión"
      description="Qué cambiaste y por qué. Queda en el historial con tu nombre y la fecha."
      error={error}
      labelAside={
        <span className="text-muted-foreground text-xs tabular-nums">
          {value.trim().length} / {ASSISTANT_NOTE_MAX}
        </span>
      }
    >
      <Textarea
        rows={2}
        maxLength={ASSISTANT_NOTE_MAX}
        placeholder="Ej.: Visitas de 45 minutos y saludo más corto"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </FormField>
  )
}

export const noteError = (note: string): string | undefined =>
  note.trim().length < ASSISTANT_NOTE_MIN
    ? `Escribe una nota de al menos ${ASSISTANT_NOTE_MIN} caracteres`
    : undefined
