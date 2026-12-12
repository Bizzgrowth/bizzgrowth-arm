import { RotateCcw } from 'lucide-react'
import { type ReactNode, useId } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { SettingsSection } from '@/features/settings/components/settings-section'

/*
 * Bloque genérico de la pestaña «Mensajes»: título, descripción, interruptor opcional,
 * «Restaurar valores por defecto» y su contenido. Los menús de la IA de clientes lo usan hoy; las
 * plantillas del copiloto (resumen, confirmación, guardado, errores, ayuda y bienvenida, con
 * variante individual y grupo) se sumarán como bloques iguales.
 */
export function MessageBlock({
  title,
  description,
  enabled,
  onEnabledChange,
  onRestore,
  isDefault,
  locked,
  invalid,
  children,
}: {
  title: string
  description?: ReactNode
  /** Sin valor: el bloque no se apaga (p. ej. un formato). */
  enabled?: boolean
  onEnabledChange?: (v: boolean) => void
  onRestore: () => void
  /** Ya está en sus valores por defecto: el botón de restaurar se desactiva. */
  isDefault: boolean
  locked: boolean
  /** Hay un error de validación dentro del bloque. */
  invalid?: boolean
  children?: ReactNode
}) {
  const id = useId()
  return (
    <SettingsSection
      title={
        <>
          {title}
          {enabled !== undefined && (
            <Badge variant={enabled ? 'success' : 'secondary'}>
              {enabled ? 'Encendido' : 'Apagado'}
            </Badge>
          )}
          {invalid && <Badge variant="destructive">Revisa los campos</Badge>}
        </>
      }
      description={description}
      readOnly={locked}
      contentClassName="grid gap-5"
      actions={
        <>
          {enabled !== undefined && onEnabledChange && (
            <div className="flex items-center gap-2">
              <Label htmlFor={`${id}-on`} className="text-sm">
                Usar
              </Label>
              <Switch
                id={`${id}-on`}
                checked={enabled}
                disabled={locked}
                onCheckedChange={onEnabledChange}
                aria-label={`Usar: ${title}`}
              />
            </div>
          )}
          {!locked && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onRestore}
              disabled={isDefault}
              title="Restaurar valores por defecto"
              aria-label={`Restaurar valores por defecto: ${title}`}
            >
              <RotateCcw />
              Restaurar
            </Button>
          )}
        </>
      }
    >
      {children}
    </SettingsSection>
  )
}

/** Contador «12/20» que se pone rojo al pasarse del límite real. */
export function CharCount({ value, max }: { value: string; max: number }) {
  const n = [...value].length
  return (
    <span
      className={n > max ? 'font-medium text-destructive text-xs' : 'text-muted-foreground text-xs'}
      aria-live="polite"
    >
      {n}/{max}
    </span>
  )
}
