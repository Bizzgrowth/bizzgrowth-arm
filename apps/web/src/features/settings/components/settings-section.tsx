import { ShieldCheck } from 'lucide-react'
import { m } from 'motion/react'
import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { slideUp } from '@/motion/presets'

/** Bloque de una pestaña de configuración: tarjeta con título, descripción y acciones. */
export function SettingsSection({
  title,
  description,
  actions,
  readOnly = false,
  children,
  className,
  contentClassName,
}: {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  /** Muestra la insignia "Solo lectura" (el rol puede ver pero no modificar). */
  readOnly?: boolean
  children: ReactNode
  className?: string
  contentClassName?: string
}) {
  return (
    <m.section variants={slideUp} initial="hidden" animate="visible">
      <Card className={cn('gap-5', className)}>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="grid gap-1.5">
            {/* h3: la pestaña ya tiene su h2 (nombre de la sección). */}
            <CardTitle as="h3" className="flex flex-wrap items-center gap-2">
              {title}
              {readOnly && (
                <Badge variant="secondary">
                  <ShieldCheck />
                  Solo lectura
                </Badge>
              )}
            </CardTitle>
            {description && <CardDescription>{description}</CardDescription>}
          </div>
          {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
        </CardHeader>
        <CardContent className={contentClassName}>{children}</CardContent>
      </Card>
    </m.section>
  )
}

/** Filas de carga (mismo alto aproximado que una fila de lista de Configuración). */
function SkeletonRows({ rows }: { rows: number }) {
  return (
    <div className="grid gap-3">
      {Array.from({ length: rows }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: placeholders estáticos
        <div key={i} className="flex items-center gap-3 rounded-xl border p-3">
          <Skeleton className="size-10 rounded-lg" />
          <div className="grid flex-1 gap-2">
            <Skeleton className="h-3.5 w-2/5" />
            <Skeleton className="h-3 w-1/4" />
          </div>
          <Skeleton className="hidden h-6 w-20 rounded-full sm:block" />
        </div>
      ))}
    </div>
  )
}

/**
 * Esqueleto de una pestaña (mismo alto aproximado que una sección con lista). Con `bare` solo
 * dibuja las filas: para usarlo DENTRO de una `SettingsSection` sin anidar una tarjeta en otra.
 */
export function TabSkeleton({ rows = 4, bare = false }: { rows?: number; bare?: boolean }) {
  if (bare) {
    return (
      <div role="status" aria-busy="true" aria-label="Cargando">
        <SkeletonRows rows={rows} />
      </div>
    )
  }
  return (
    <Card className="gap-5" aria-busy="true" aria-label="Cargando sección">
      <div className="grid gap-2 px-5">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-3.5 w-80 max-w-full" />
      </div>
      <div className="px-5">
        <SkeletonRows rows={rows} />
      </div>
    </Card>
  )
}

/** Aviso en línea (info, éxito, advertencia o error) con icono. */
export function InlineNotice({
  tone = 'info',
  icon,
  title,
  children,
  className,
}: {
  tone?: 'info' | 'success' | 'warning' | 'destructive'
  icon?: ReactNode
  title?: ReactNode
  children?: ReactNode
  className?: string
}) {
  const tones = {
    info: 'border-info/25 bg-info/8 text-foreground [&_svg]:text-info',
    success: 'border-success/25 bg-success/8 text-foreground [&_svg]:text-success',
    warning:
      'border-warning/40 bg-warning/12 text-foreground [&_svg]:text-warning-foreground dark:[&_svg]:text-warning',
    destructive: 'border-destructive/25 bg-destructive/8 text-foreground [&_svg]:text-destructive',
  }
  return (
    <div
      role={tone === 'destructive' ? 'alert' : 'status'}
      className={cn(
        'flex gap-3 rounded-xl border px-4 py-3 text-sm [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0',
        tones[tone],
        className,
      )}
    >
      {icon}
      <div className="grid gap-1">
        {title && <p className="font-medium">{title}</p>}
        {children && <div className="text-muted-foreground">{children}</div>}
      </div>
    </div>
  )
}
