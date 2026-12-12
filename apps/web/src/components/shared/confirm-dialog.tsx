import { type ReactNode, useEffect, useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { ResponsiveDialog } from './responsive-dialog'

/**
 * Confirmación de acciones (borrar, cancelar, completar…). Con `reason` pide un texto
 * (opcional u obligatorio) que se entrega a `onConfirm`. Mientras `loading` no se cierra.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = 'Confirmar',
  cancelLabel = 'Volver',
  destructive = false,
  loading = false,
  reason,
  onConfirm,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  description?: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  destructive?: boolean
  loading?: boolean
  reason?: { label: string; placeholder?: string; required?: boolean; maxLength?: number }
  onConfirm: (reason: string) => void
  children?: ReactNode
}) {
  const [text, setText] = useState('')
  const id = useId()
  useEffect(() => {
    if (open) setText('')
  }, [open])

  const missing = !!reason?.required && text.trim().length === 0

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={(o) => {
        if (!loading) onOpenChange(o)
      }}
      title={title}
      description={description}
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button
            variant={destructive ? 'destructive' : 'default'}
            loading={loading}
            disabled={missing}
            onClick={() => onConfirm(text.trim())}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children}
      {reason && (
        <div className="grid gap-2">
          <Label htmlFor={id}>
            {reason.label}
            {!reason.required && <span className="text-muted-foreground"> (opcional)</span>}
          </Label>
          <Textarea
            id={id}
            value={text}
            maxLength={reason.maxLength ?? 500}
            placeholder={reason.placeholder}
            onChange={(e) => setText(e.target.value)}
            rows={3}
          />
          <p className="text-right text-muted-foreground text-xs tabular-nums">
            {text.length}/{reason.maxLength ?? 500}
          </p>
        </div>
      )}
    </ResponsiveDialog>
  )
}
