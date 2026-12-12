import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'

type Tone = 'success' | 'warning' | 'secondary' | 'destructive'

const DOT: Record<Tone, string> = {
  success: 'bg-success',
  warning: 'bg-warning',
  secondary: 'bg-muted-foreground/60',
  destructive: 'bg-destructive',
}

/** Insignia de estado con punto (late suave si está vivo o esperando). */
export function StatusPill({
  tone,
  label,
  pulse = false,
  className,
}: {
  tone: Tone
  label: string
  pulse?: boolean
  className?: string
}) {
  return (
    <Badge variant={tone} className={cn('gap-1.5 whitespace-nowrap', className)}>
      <span className="relative flex size-2" aria-hidden="true">
        {pulse && (
          <span
            className={cn(
              'absolute inline-flex size-full animate-ping rounded-full opacity-75 motion-reduce:hidden',
              DOT[tone],
              tone === 'success' && '[animation-duration:2.5s]',
            )}
          />
        )}
        <span className={cn('relative inline-flex size-2 rounded-full', DOT[tone])} />
      </span>
      {label}
    </Badge>
  )
}
