import type { Permission } from '@inmobiliaria/contracts'
import type { LucideIcon } from 'lucide-react'
import { LayoutGroup, m } from 'motion/react'
import { Tabs as TabsPrimitive } from 'radix-ui'
import { type ReactNode, Suspense } from 'react'
import { PageHeader } from '@/components/ui/page-header'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { cn } from '@/lib/utils'
import { spring } from '@/motion/presets'

/** Props comunes de cada sección: `canManage` = el rol puede modificarla. */
export interface SectionProps {
  canManage: boolean
}

/** Metadatos de una sección (sin componentes: los usan la página y la paleta de comandos). */
export interface SectionMeta {
  label: string
  description: string
  icon: LucideIcon
  /** Permiso para modificar (sin él se ve en solo lectura). */
  manage?: Permission
  /**
   * Permiso para VER la sección (matriz de contracts). Sin él la sección no existe para el rol:
   * se oculta y la API responde 404 genérico a sus rutas.
   */
  view?: Permission
  /** Palabras extra para la búsqueda de la paleta. */
  keywords?: string
}

export interface SectionGroup<T extends string> {
  id: string
  /** Título del grupo en la navegación; sin él la lista se nombra con `navLabel`. */
  label?: string
  tabs: readonly T[]
}

/** Grupos con solo las secciones que el rol puede ver (los vacíos desaparecen). */
export function visibleGroups<T extends string>(
  groups: readonly SectionGroup<T>[],
  meta: Record<T, SectionMeta>,
  can: (p: Permission) => boolean,
  hidden: (tab: T) => boolean = () => false,
): SectionGroup<T>[] {
  return groups
    .map((g) => ({
      ...g,
      tabs: g.tabs.filter((t) => {
        if (hidden(t)) return false
        const view = meta[t].view
        return !view || can(view)
      }),
    }))
    .filter((g) => g.tabs.length > 0)
}

/**
 * Página de un módulo con secciones (Configuración, Conectores, Mi cuenta): navegación secundaria
 * ligada a `?tab=` (la ruta controla `current`). En escritorio la navegación es vertical y fija;
 * en tablet y móvil, un selector de sección a ancho completo (sin scroll horizontal). Solo se
 * pintan las secciones de `groups` (ya filtradas por permiso con `visibleGroups`).
 */
export function SectionedPage<T extends string>({
  id,
  title,
  description,
  navLabel,
  groups,
  meta,
  current,
  onChange,
  render,
  fallback,
}: {
  /** Prefijo de ids y del indicador animado (único por módulo). */
  id: string
  title: string
  description: ReactNode
  navLabel: string
  groups: readonly SectionGroup<T>[]
  meta: Record<T, SectionMeta>
  current: T
  onChange: (tab: T) => void
  render: (tab: T) => ReactNode
  fallback: ReactNode
}) {
  const visible = groups.flatMap((g) => g.tabs)
  const active = meta[current]
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:gap-8">
      <PageHeader title={title} description={description} />
      <TabsPrimitive.Root
        value={current}
        onValueChange={(v) => onChange(v as T)}
        orientation="vertical"
        className="grid min-w-0 gap-6 lg:grid-cols-[13.5rem_minmax(0,1fr)] lg:gap-10"
      >
        {/* Tablet y móvil: selector de sección (la lista de pestañas solo se muestra en escritorio). */}
        <Select value={current} onValueChange={(v) => onChange(v as T)}>
          <SelectTrigger className="h-11 lg:hidden" aria-label={navLabel}>
            <span className="flex min-w-0 items-center gap-2.5">
              <active.icon className="size-4 shrink-0 text-primary" aria-hidden="true" />
              <span className="truncate">
                <SelectValue />
              </span>
            </span>
          </SelectTrigger>
          <SelectContent>
            {groups.map((group, i) => (
              <SelectGroup key={group.id}>
                {i > 0 && <SelectSeparator />}
                {group.label && <SelectLabel>{group.label}</SelectLabel>}
                {group.tabs.map((t) => (
                  <SelectItem key={t} value={t}>
                    {meta[t].label}
                  </SelectItem>
                ))}
              </SelectGroup>
            ))}
          </SelectContent>
        </Select>
        <LayoutGroup id={`${id}-nav`}>
          <div
            data-section-nav={id}
            className="hidden min-w-0 lg:sticky lg:top-24 lg:grid lg:content-start lg:gap-5 lg:self-start"
          >
            {groups.map((group) => (
              <div key={group.id} className="grid content-start gap-1">
                {group.label && (
                  <h2
                    id={`${id}-group-${group.id}`}
                    className="px-2.5 font-semibold text-[0.6875rem] text-muted-foreground uppercase tracking-[0.08em]"
                  >
                    {group.label}
                  </h2>
                )}
                <TabsPrimitive.List
                  aria-labelledby={group.label ? `${id}-group-${group.id}` : undefined}
                  aria-label={group.label ? undefined : navLabel}
                  className="grid gap-0.5"
                >
                  {group.tabs.map((t) => (
                    <SectionTrigger key={t} id={id} tab={t} meta={meta[t]} active={t === current} />
                  ))}
                </TabsPrimitive.List>
              </div>
            ))}
          </div>
        </LayoutGroup>

        <div className="grid min-w-0 content-start gap-6">
          <header key={current} className="content-in flex items-start gap-3.5">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl border bg-card text-primary shadow-xs">
              <active.icon className="size-[1.125rem]" aria-hidden="true" />
            </span>
            <div className="grid gap-0.5">
              <h2 className="font-semibold text-lg leading-tight">{active.label}</h2>
              <p className="text-muted-foreground text-sm">{active.description}</p>
            </div>
          </header>
          {visible.map((t) => (
            <TabsPrimitive.Content
              key={t}
              value={t}
              className="content-in grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6 outline-none"
            >
              <Suspense fallback={fallback}>{render(t)}</Suspense>
            </TabsPrimitive.Content>
          ))}
        </div>
      </TabsPrimitive.Root>
    </div>
  )
}

function SectionTrigger({
  id,
  tab,
  meta,
  active,
}: {
  id: string
  tab: string
  meta: SectionMeta
  active: boolean
}) {
  const { icon: Icon, label } = meta
  return (
    <TabsPrimitive.Trigger
      value={tab}
      data-section-tab={tab}
      className={cn(
        'group/tab relative flex h-9 shrink-0 items-center gap-2.5 whitespace-nowrap rounded-lg px-2.5 font-medium text-sm outline-none',
        'text-muted-foreground transition-colors duration-150 hover:bg-primary/[0.07] hover:text-foreground dark:hover:bg-white/[0.05]',
        'focus-visible:ring-[3px] focus-visible:ring-ring/35 data-[state=active]:text-foreground data-[state=active]:hover:bg-transparent',
      )}
    >
      {active && (
        <m.span
          layoutId={`${id}-nav-active`}
          transition={spring.snappy}
          aria-hidden="true"
          className="absolute inset-0 rounded-lg bg-card shadow-xs ring-1 ring-border"
        />
      )}
      <Icon
        className={cn(
          'relative z-10 size-4 shrink-0 transition-colors',
          active ? 'text-primary' : 'group-hover/tab:text-primary',
        )}
        aria-hidden="true"
      />
      <span className="relative z-10">{label}</span>
    </TabsPrimitive.Trigger>
  )
}
