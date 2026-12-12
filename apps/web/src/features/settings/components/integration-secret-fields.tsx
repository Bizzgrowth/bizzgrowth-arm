import { Eraser, Lock, Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { PasswordInput } from '@/components/ui/password-input'
import type { SecretField } from '../integration-fields'

/**
 * Credenciales de una integración: SOLO ESCRITURA. Los campos nacen siempre vacíos (aunque haya
 * un valor guardado), un campo vacío conserva lo guardado y "Borrar" envía `null`.
 */
export function IntegrationSecretFields({
  idPrefix,
  fields,
  saved,
  values,
  cleared,
  onChange,
  onToggleClear,
}: {
  idPrefix: string
  fields: SecretField[]
  /** Claves con valor guardado (`secretsSet`). */
  saved: readonly string[]
  values: Record<string, string>
  cleared: ReadonlySet<string>
  onChange: (key: string, value: string) => void
  onToggleClear: (key: string) => void
}) {
  const anySaved = fields.some((s) => saved.includes(s.key))
  return (
    <fieldset className="grid gap-4">
      <legend className="mb-1 flex items-center gap-1.5 font-medium text-muted-foreground text-xs uppercase tracking-wide">
        <Lock className="size-3.5" aria-hidden="true" />
        Credenciales
      </legend>
      <p className="text-muted-foreground text-xs">
        Se guardan cifradas y nunca se vuelven a mostrar.
        {anySaved && ' Deja un campo vacío para conservar el valor guardado.'}
      </p>
      {fields.map((s) => {
        const fid = `${idPrefix}-sec-${s.key}`
        const isSaved = saved.includes(s.key)
        const isCleared = cleared.has(s.key)
        return (
          <div key={s.key} className="grid gap-2">
            <div className="flex min-h-7 items-center justify-between gap-2">
              <Label htmlFor={fid}>
                {s.label}
                {s.optional && (
                  <span className="font-normal text-muted-foreground">(opcional)</span>
                )}
              </Label>
              {isSaved && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7"
                  onClick={() => onToggleClear(s.key)}
                >
                  {isCleared ? <Undo2 /> : <Eraser />}
                  {isCleared ? 'Conservar' : 'Borrar'}
                </Button>
              )}
            </div>
            <PasswordInput
              id={fid}
              name={`secret-${s.key}`}
              autoComplete="new-password"
              spellCheck={false}
              disabled={isCleared}
              placeholder={
                isCleared
                  ? 'Se borrará al guardar'
                  : isSaved
                    ? '•••••••• guardado · escribe para reemplazar'
                    : 'Pega aquí el valor'
              }
              value={isCleared ? '' : (values[s.key] ?? '')}
              onChange={(e) => onChange(s.key, e.target.value)}
            />
            {s.description && <p className="text-muted-foreground text-xs">{s.description}</p>}
          </div>
        )
      })}
    </fieldset>
  )
}
