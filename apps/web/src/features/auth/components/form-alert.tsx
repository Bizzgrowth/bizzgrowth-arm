import { AlertCircle } from 'lucide-react'
import type { ReactNode } from 'react'

/** Error del formulario (no de un campo): visible, anunciado y sin depender de un toast. */
export function FormAlert({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div
      role="alert"
      className="flex gap-2.5 rounded-xl border border-destructive/30 bg-destructive/8 px-3.5 py-3 text-sm"
    >
      <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
      <div className="grid gap-0.5">
        <p className="font-medium text-foreground">{title}</p>
        {children ? <div className="text-muted-foreground text-xs">{children}</div> : null}
      </div>
    </div>
  )
}
