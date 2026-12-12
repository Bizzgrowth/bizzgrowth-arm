import {
  PROPERTY_WHATSAPP_DEFAULT,
  PROPERTY_WHATSAPP_VARIABLES,
  renderPropertyWhatsapp,
} from '@inmobiliaria/contracts'
import { useRef } from 'react'
import { Button } from '@/components/ui/button'
import { FormField } from '@/components/ui/form-field'
import { Textarea } from '@/components/ui/textarea'

const VARIABLE_HINT: Record<(typeof PROPERTY_WHATSAPP_VARIABLES)[number], string> = {
  inmueble: 'Nombre del inmueble',
  codigo: 'Código',
  enlace: 'Enlace de la ficha',
}

/**
 * Mensaje prellenado del botón de WhatsApp de cada inmueble (portal y ficha). Vacío = el
 * de siempre. Variables con un clic, vista previa con un inmueble de ejemplo y aviso de emojis
 * (`wa.me` los daña: se quitan al enviar).
 */
export function WhatsappMessageField({
  value,
  onChange,
  disabled,
  error,
  slug,
}: {
  value: string
  onChange: (v: string) => void
  disabled?: boolean
  error?: string
  slug: string
}) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const insert = (name: string) => {
    const el = ref.current
    const token = `{${name}}`
    const base = value || PROPERTY_WHATSAPP_DEFAULT
    if (!el || !value) return onChange(`${base}${base.endsWith('\n') ? '' : ' '}${token}`)
    const start = el.selectionStart ?? value.length
    const end = el.selectionEnd ?? value.length
    onChange(value.slice(0, start) + token + value.slice(end))
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(start + token.length, start + token.length)
    })
  }
  const origin = typeof window === 'undefined' ? '' : window.location.origin
  const preview = renderPropertyWhatsapp(value, {
    title: 'Apartamento 101 · Chía',
    code: 'PROP-00001',
    url: `${origin}/p/${slug}/propiedades/…`,
  })
  return (
    <div className="grid gap-2 sm:col-span-2">
      <FormField
        label="Mensaje del botón de WhatsApp"
        description="Lo que le aparece escrito al visitante cuando toca WhatsApp en un inmueble. Déjalo vacío para usar el de siempre."
        error={error}
      >
        <Textarea
          ref={ref}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={PROPERTY_WHATSAPP_DEFAULT}
          rows={3}
          maxLength={500}
          disabled={disabled}
        />
      </FormField>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-muted-foreground text-xs">Insertar:</span>
        {PROPERTY_WHATSAPP_VARIABLES.map((v) => (
          <Button
            key={v}
            type="button"
            size="sm"
            variant="outline"
            className="h-7 px-2 text-xs"
            disabled={disabled}
            onClick={() => insert(v)}
            title={VARIABLE_HINT[v]}
          >
            {`{${v}}`}
          </Button>
        ))}
      </div>
      <div className="rounded-lg bg-muted/60 px-3 py-2">
        <p className="mb-1 font-medium text-muted-foreground text-xs">Así le llega:</p>
        <p className="whitespace-pre-line break-words text-sm">{preview}</p>
      </div>
      <p className="text-muted-foreground text-xs">
        Sin emojis: WhatsApp los daña al abrir el enlace, así que no se envían.
      </p>
    </div>
  )
}
