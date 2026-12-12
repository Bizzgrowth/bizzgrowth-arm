import {
  CONSENT_TEXTS,
  type ConsentPurpose,
  LEGAL_DOCUMENTS,
  type LegalDocumentKey,
} from '@inmobiliaria/contracts/legal'
import { ChevronDown } from 'lucide-react'
import { useState } from 'react'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'

/*
 * Casilla de autorización de datos (Ley 1581 art. 9, Decreto 1377 art. 7). NUNCA viene
 * marcada y el formulario no se envía sin ella. Muestra el texto EXACTO de `CONSENT_TEXTS`
 * (contracts): la API guarda su versión y su huella SHA-256 como evidencia. Debajo, los enlaces
 * a los documentos a los que remite el texto.
 * `collapsible` (formularios públicos) muestra solo la casilla con su línea corta y «Ver
 * detalle» despliega el texto completo y los enlaces. El texto NO cambia ni se quita del
 * documento: plegado sigue siendo la descripción accesible de la casilla (`aria-describedby`).
 */

/** Error al enviar sin la casilla; el formulario lo quita en cuanto se marca. */
export const CONSENT_REQUIRED_MESSAGE =
  'Debes autorizar el tratamiento de tus datos para continuar.'

const LINKS: Record<ConsentPurpose, LegalDocumentKey[]> = {
  portal_interest: ['privacy', 'notice'],
  portal_visit: ['privacy', 'notice'],
  portal_contact: ['privacy', 'notice'],
  partner_request: ['privacy', 'notice'],
  panel_account: ['terms', 'privacy'],
  messaging_notice: ['notice', 'privacy'],
  manual_entry: ['transmission', 'privacy'],
  revocation: ['notice', 'privacy'],
  data_suppression: ['privacy'],
}

export function ConsentField({
  id,
  purpose,
  checked,
  onCheckedChange,
  invalid = false,
  errorId,
  className,
  collapsible = false,
}: {
  id: string
  purpose: ConsentPurpose
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  /** Se intentó enviar sin marcarla: borde de error y `aria-invalid`. */
  invalid?: boolean
  /** Id del mensaje de error que la describe (si lo hay). */
  errorId?: string
  className?: string
  /** Texto legal plegado tras «Ver detalle» (formularios públicos). */
  collapsible?: boolean
}) {
  const textId = `${id}-texto`
  const detailId = `${id}-detalle`
  const [open, setOpen] = useState(!collapsible)
  return (
    <div
      className={cn(
        'grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2.5 gap-y-1.5 rounded-xl border p-3 transition-colors',
        invalid ? 'border-destructive/60 bg-destructive/5' : 'border-border bg-muted/30',
        className,
      )}
    >
      <Checkbox
        id={id}
        checked={checked}
        onCheckedChange={(v) => onCheckedChange(v === true)}
        className="mt-0.5"
        aria-required="true"
        aria-invalid={invalid || undefined}
        aria-describedby={[textId, invalid ? errorId : undefined].filter(Boolean).join(' ')}
      />
      <div className="grid gap-1.5">
        <Label htmlFor={id} className="font-medium leading-snug">
          {purpose === 'panel_account'
            ? 'Acepto los términos y autorizo el tratamiento de mis datos'
            : 'Autorizo el tratamiento de mis datos personales'}
        </Label>
        {collapsible && (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={detailId}
            onClick={() => setOpen((o) => !o)}
            className="-ml-1 inline-flex min-h-6 w-fit items-center gap-1 rounded-md px-1 font-medium text-primary text-xs outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/30"
          >
            {open ? 'Ocultar detalle' : 'Ver detalle'}
            <ChevronDown
              className={cn('size-3.5 transition-transform duration-200', open && 'rotate-180')}
              aria-hidden="true"
            />
          </button>
        )}
        <div id={detailId} hidden={!open} className="grid gap-1.5">
          <p id={textId} className="text-pretty text-muted-foreground text-xs leading-relaxed">
            {CONSENT_TEXTS[purpose].text}
          </p>
          {/* min-h-6: al apilarse en móvil cada enlace conserva 24 px de área táctil (WCAG 2.5.8). */}
          <p className="flex flex-wrap gap-x-3 text-xs">
            {LINKS[purpose].map((key) => (
              <a
                key={key}
                href={LEGAL_DOCUMENTS[key].path}
                target="_blank"
                rel="noopener"
                className="inline-flex min-h-6 items-center font-medium text-primary underline underline-offset-2"
              >
                {LEGAL_DOCUMENTS[key].shortTitle}
              </a>
            ))}
          </p>
        </div>
      </div>
    </div>
  )
}
