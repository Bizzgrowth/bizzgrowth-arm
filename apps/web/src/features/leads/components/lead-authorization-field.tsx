import { CONSENT_TEXTS, LEGAL_DOCUMENTS } from '@inmobiliaria/contracts/legal'
import { ShieldCheck } from 'lucide-react'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'

/*
 * (Ley 1581 art. 9; Decreto 1377 art. 8): al registrar un cliente a mano, quien lo registra
 * declara que la inmobiliaria tiene su autorización. NUNCA viene marcada; sin ella no se crea el
 * lead (también lo exige la API). Queda como evidencia (`manual_entry`) con quién la declaró.
 */
export function LeadAuthorizationField({
  checked,
  onCheckedChange,
  error,
}: {
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  error?: string
}) {
  const id = 'lead-data-authorization'
  return (
    <div className="grid gap-1.5">
      <div
        className={cn(
          'grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-1.5 rounded-xl border p-4 transition-colors',
          error ? 'border-destructive/60 bg-destructive/5' : 'border-border bg-muted/30',
        )}
      >
        <Checkbox
          id={id}
          checked={checked}
          onCheckedChange={(v) => onCheckedChange(v === true)}
          className="mt-0.5"
          aria-required="true"
          aria-invalid={error ? true : undefined}
          aria-describedby={[`${id}-texto`, error ? `${id}-error` : undefined]
            .filter(Boolean)
            .join(' ')}
        />
        <div className="grid gap-1.5">
          <Label htmlFor={id} className="flex items-center gap-1.5 font-medium leading-snug">
            <ShieldCheck className="size-4 text-primary" aria-hidden="true" />
            Tengo la autorización del titular para tratar sus datos
          </Label>
          <p
            id={`${id}-texto`}
            className="text-pretty text-muted-foreground text-xs leading-relaxed"
          >
            {CONSENT_TEXTS.manual_entry.text}{' '}
            <a
              href={LEGAL_DOCUMENTS.transmission.path}
              target="_blank"
              rel="noopener"
              className="font-medium text-primary underline underline-offset-2"
            >
              {LEGAL_DOCUMENTS.transmission.shortTitle}
            </a>
          </p>
        </div>
      </div>
      {error && (
        <p id={`${id}-error`} role="alert" className="text-destructive text-xs">
          {error}
        </p>
      )}
    </div>
  )
}
