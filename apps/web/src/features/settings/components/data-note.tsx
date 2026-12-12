import { ShieldCheck } from 'lucide-react'
import { cn } from '@/lib/utils'

/** Aviso breve de qué datos salen hacia un tercero (tarjeta y panel de la integración). */
export function DataNote({ text, className }: { text: string; className?: string }) {
  return (
    <p
      className={cn(
        'flex items-start gap-2 rounded-lg border border-dashed bg-muted/40 px-3 py-2 text-muted-foreground text-xs leading-relaxed',
        className,
      )}
    >
      <ShieldCheck className="mt-px size-3.5 shrink-0 text-primary" aria-hidden="true" />
      <span>{text}</span>
    </p>
  )
}
