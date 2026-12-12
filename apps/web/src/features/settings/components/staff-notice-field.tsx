import {
  renderStaffNotice,
  STAFF_NOTICE_DEFAULTS,
  STAFF_NOTICE_LABELS,
  STAFF_NOTICE_MAX,
  STAFF_NOTICE_VARIABLES,
  type StaffNoticeKey,
  staffNoticeSample,
  unknownStaffNoticeVariables,
} from '@inmobiliaria/contracts'
import { RotateCcw } from 'lucide-react'
import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'

/**
 * Texto de un aviso al equipo (cita nueva, cancelada, reprogramada…): sin texto propio sale
 * el de siempre; «Personalizar» lo copia para editarlo. Variables con un clic, vista previa con
 * datos de ejemplo y «Restablecer» (mismo patrón del mensaje del botón de WhatsApp).
 */
export function StaffNoticeField({
  noticeKey,
  value,
  onChange,
  disabled,
}: {
  noticeKey: StaffNoticeKey
  /** Texto propio; vacío = el de siempre. */
  value: string
  onChange: (v: string) => void
  disabled?: boolean
}) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const { title, when } = STAFF_NOTICE_LABELS[noticeKey]
  const custom = value.trim() !== ''
  // Abierto al pulsar «Personalizar» aunque se borre todo el texto (vacío = el de siempre).
  const [open, setOpen] = useState(false)
  const editing = open || custom
  const unknown = custom ? unknownStaffNoticeVariables(noticeKey, value) : []
  const origin = typeof window === 'undefined' ? '' : window.location.origin
  const sample = {
    ...staffNoticeSample(noticeKey),
    enlace_ficha: `${origin}/p/tu-inmobiliaria/propiedades/…`,
    enlace_chat: `${origin}/bandeja?c=…`,
  }
  const preview = renderStaffNotice(noticeKey, value, sample)

  const insert = (name: string) => {
    const token = `{${name}}`
    const el = ref.current
    if (!el) return onChange(`${value}${value.endsWith('\n') || !value ? '' : ' '}${token}`)
    const start = el.selectionStart ?? value.length
    const end = el.selectionEnd ?? value.length
    onChange(value.slice(0, start) + token + value.slice(end))
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(start + token.length, start + token.length)
    })
  }
  const id = `staff-notice-${noticeKey}`

  return (
    <div className="grid gap-3 rounded-xl border p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="grid min-w-0 flex-1 gap-0.5">
          <h4 className="font-medium text-sm" id={`${id}-title`}>
            {title}
          </h4>
          <p className="text-muted-foreground text-xs">{when}</p>
        </div>
        {editing ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 shrink-0 gap-1.5 px-2 text-xs"
            disabled={disabled}
            onClick={() => {
              setOpen(false)
              onChange('')
            }}
          >
            <RotateCcw aria-hidden="true" />
            Restablecer
          </Button>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 shrink-0 px-2 text-xs"
            disabled={disabled}
            onClick={() => {
              setOpen(true)
              onChange(STAFF_NOTICE_DEFAULTS[noticeKey])
            }}
          >
            Personalizar
          </Button>
        )}
      </div>

      {editing && (
        <>
          <Textarea
            id={id}
            ref={ref}
            aria-labelledby={`${id}-title`}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            rows={Math.min(12, Math.max(4, value.split('\n').length + 1))}
            maxLength={STAFF_NOTICE_MAX}
            disabled={disabled}
            aria-invalid={unknown.length > 0 || undefined}
            placeholder="Vacío = el de siempre"
          />
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-muted-foreground text-xs">Insertar:</span>
            {STAFF_NOTICE_VARIABLES[noticeKey].map((v) => (
              <Button
                key={v.name}
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2 text-xs"
                disabled={disabled}
                onClick={() => insert(v.name)}
                title={v.label}
              >
                {`{${v.name}}`}
              </Button>
            ))}
          </div>
          {unknown.length > 0 && (
            <p role="alert" className="text-destructive text-xs">
              Variable no reconocida en este aviso: {unknown.map((u) => `{${u}}`).join(', ')}
            </p>
          )}
        </>
      )}

      <div className="rounded-lg bg-muted/60 px-3 py-2">
        <p className="mb-1 font-medium text-muted-foreground text-xs">
          {custom ? 'Así les llega:' : 'Así les llega (el de siempre):'}
        </p>
        <p className="whitespace-pre-line break-words text-sm">{preview}</p>
      </div>
    </div>
  )
}
