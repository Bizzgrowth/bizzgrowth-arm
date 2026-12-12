import type { LucideIcon } from 'lucide-react'
import { Check, Hammer } from 'lucide-react'
import { m } from 'motion/react'
import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { DataToolbar } from '@/components/ui/data-toolbar'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { Skeleton, SkeletonText } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { slideUp, staggerContainer, staggerItem } from '@/motion/presets'

export type PlaceholderLayout = 'list' | 'board' | 'detail' | 'form' | 'none'

function ListPreview() {
  return (
    <div className="grid gap-0 divide-y">
      {Array.from({ length: 6 }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: placeholders estáticos
        <div key={i} className="flex items-center gap-4 px-5 py-3.5">
          <Skeleton className="size-10 rounded-lg" />
          <div className="grid flex-1 gap-2">
            <Skeleton className="h-3.5 w-2/5" />
            <Skeleton className="h-3 w-1/4" />
          </div>
          <Skeleton className="hidden h-6 w-20 rounded-full sm:block" />
          <Skeleton className="hidden h-3.5 w-24 md:block" />
        </div>
      ))}
    </div>
  )
}

function BoardPreview() {
  return (
    <div className="grid gap-4 p-5 sm:grid-cols-2 xl:grid-cols-4">
      {Array.from({ length: 4 }, (_, col) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: placeholders estáticos
        <div key={col} className="grid content-start gap-3 rounded-xl bg-muted/50 p-3">
          <Skeleton className="h-4 w-24" />
          {Array.from({ length: 3 - (col % 2) }, (_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: placeholders estáticos
            <div key={i} className="grid gap-2 rounded-lg border bg-card p-3">
              <Skeleton className="h-3.5 w-3/4" />
              <Skeleton className="h-3 w-1/2" />
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

function DetailPreview() {
  return (
    <div className="grid gap-5 p-5 lg:grid-cols-[1fr_20rem]">
      <div className="grid gap-4">
        <Skeleton className="aspect-[16/7] w-full rounded-xl" />
        <SkeletonText lines={4} />
      </div>
      <div className="grid content-start gap-3 rounded-xl border p-4">
        <Skeleton className="h-4 w-1/2" />
        <SkeletonText lines={5} />
      </div>
    </div>
  )
}

function FormPreview() {
  return (
    <div className="grid gap-5 p-5 sm:grid-cols-2">
      {Array.from({ length: 6 }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: placeholders estáticos
        <div key={i} className={cn('grid gap-2', i === 4 && 'sm:col-span-2')}>
          <Skeleton className="h-3.5 w-28" />
          <Skeleton className={cn('h-10 w-full rounded-lg', i === 4 && 'h-24')} />
        </div>
      ))}
    </div>
  )
}

const previews: Record<Exclude<PlaceholderLayout, 'none'>, () => ReactNode> = {
  list: ListPreview,
  board: BoardPreview,
  detail: DetailPreview,
  form: FormPreview,
}

/**
 * Página provisional pulida: cabecera, estado "en construcción" con lo que traerá la sección
 * y una vista previa (skeleton) de su estructura. Se reemplaza en las fases de features.
 */
export function SectionPlaceholder({
  icon,
  title,
  description,
  actions,
  upcoming = [],
  layout = 'list',
  toolbar = false,
  phase = 'F5.2',
  children,
}: {
  icon: LucideIcon
  title: string
  description?: ReactNode
  actions?: ReactNode
  upcoming?: string[]
  layout?: PlaceholderLayout
  toolbar?: boolean
  phase?: string
  children?: ReactNode
}) {
  const Preview = layout === 'none' ? null : previews[layout]
  return (
    <div className="grid gap-6">
      <PageHeader title={title} description={description} actions={actions} />
      {toolbar && <DataToolbar disabled searchPlaceholder={`Buscar en ${title.toLowerCase()}…`} />}
      {children}
      <m.div variants={slideUp} initial="hidden" animate="visible">
        <Card className="gap-0 overflow-hidden py-0">
          <div className="relative border-b bg-gradient-to-b from-primary/[0.04] to-transparent">
            <EmptyState
              icon={icon}
              title={
                <span className="inline-flex flex-wrap items-center justify-center gap-2">
                  Sección en construcción
                  <Badge variant="soft">
                    <Hammer />
                    Fase {phase}
                  </Badge>
                </span>
              }
              description="La estructura, permisos y navegación ya están listos; los datos se conectan con la API en la siguiente fase."
            >
              {upcoming.length > 0 && (
                <m.ul
                  variants={staggerContainer(0.05, 0.25)}
                  initial="hidden"
                  animate="visible"
                  className="mt-1 grid gap-2 text-left text-sm sm:grid-cols-2"
                >
                  {upcoming.map((item) => (
                    <m.li key={item} variants={staggerItem} className="flex items-start gap-2">
                      <Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
                      <span className="text-muted-foreground">{item}</span>
                    </m.li>
                  ))}
                </m.ul>
              )}
            </EmptyState>
          </div>
          {Preview && (
            <div
              aria-hidden="true"
              className="pointer-events-none select-none opacity-70 [mask-image:linear-gradient(to_bottom,black_40%,transparent)]"
            >
              <Preview />
            </div>
          )}
        </Card>
      </m.div>
    </div>
  )
}
