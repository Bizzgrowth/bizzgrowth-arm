import { zodResolver } from '@hookform/resolvers/zod'
import { escalationNoteSchema } from '@inmobiliaria/contracts'
import { Send } from 'lucide-react'
import { m } from 'motion/react'
import type { ReactNode } from 'react'
import { useForm } from 'react-hook-form'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton, SkeletonText } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { slideUp } from '@/motion/presets'

/* Piezas del detalle de una escalación: tarjeta de sección, dato, nota interna y esqueleto. */

export function Section({
  title,
  description,
  icon,
  action,
  children,
}: {
  title: string
  description?: string
  icon?: ReactNode
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <m.section variants={slideUp} className="min-w-0">
      <Card className="gap-4">
        <CardHeader className={action ? 'grid-cols-[1fr_auto]' : undefined}>
          <CardTitle className="flex items-center gap-2">
            {icon && <span className="text-muted-foreground">{icon}</span>}
            {title}
          </CardTitle>
          {/* En móvil la descripción ocupa todo el ancho bajo el título y la acción. */}
          {description && (
            <CardDescription className={action ? 'row-start-2 max-sm:col-span-2' : undefined}>
              {description}
            </CardDescription>
          )}
          {action && (
            <div className="col-start-2 row-start-1 self-start justify-self-end">{action}</div>
          )}
        </CardHeader>
        <CardContent>{children}</CardContent>
      </Card>
    </m.section>
  )
}

/** Par término/valor de un `<dl>` (hijo directo: `className` para ocupar columnas). */
export function Info({
  label,
  children,
  className,
}: {
  label: string
  children: ReactNode
  className?: string
}) {
  return (
    <div className={cn('grid gap-0.5', className)}>
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="text-sm">{children}</dd>
    </div>
  )
}

export function NoteForm({
  loading,
  onSubmit,
}: {
  loading: boolean
  onSubmit: (note: string, reset: () => void) => void
}) {
  const form = useForm<{ note: string }>({
    resolver: zodResolver(escalationNoteSchema),
    defaultValues: { note: '' },
  })
  return (
    <form
      onSubmit={form.handleSubmit((v) => onSubmit(v.note, () => form.reset({ note: '' })))}
      className="mb-6 grid gap-2"
      noValidate
    >
      <label htmlFor="escalation-note" className="sr-only">
        Agregar nota
      </label>
      <Textarea
        id="escalation-note"
        rows={2}
        placeholder="Agrega una nota interna para el equipo…"
        aria-invalid={form.formState.errors.note ? true : undefined}
        {...form.register('note')}
      />
      <div className="flex items-center justify-between gap-2">
        <span className="text-destructive text-xs" role="alert">
          {form.formState.errors.note?.message}
        </span>
        <Button type="submit" size="sm" variant="secondary" loading={loading}>
          <Send />
          Agregar nota
        </Button>
      </div>
    </form>
  )
}

export function DetailSkeleton() {
  return (
    <div className="grid gap-6" aria-busy="true">
      <span className="sr-only">Cargando escalación…</span>
      <div className="grid gap-3">
        <Skeleton className="h-8 w-28" />
        <div className="flex gap-2">
          <Skeleton className="h-5 w-20" />
          <Skeleton className="h-5 w-20 rounded-full" />
          <Skeleton className="h-5 w-16 rounded-full" />
        </div>
        <Skeleton className="h-9 w-2/3" />
        <Skeleton className="h-4 w-1/3" />
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="grid gap-6">
          {[0, 1, 2].map((i) => (
            <div key={i} className="rounded-2xl border bg-card p-5">
              <Skeleton className="mb-4 h-5 w-40" />
              <SkeletonText lines={4} />
            </div>
          ))}
        </div>
        <div className="grid content-start gap-6">
          {[0, 1].map((i) => (
            <div key={i} className="rounded-2xl border bg-card p-5">
              <Skeleton className="mb-4 h-5 w-24" />
              <SkeletonText lines={3} />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
