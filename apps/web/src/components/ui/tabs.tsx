import { LayoutGroup, m } from 'motion/react'
import { Tabs as TabsPrimitive } from 'radix-ui'
import {
  type ComponentProps,
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import { cn } from '@/lib/utils'
import { spring } from '@/motion/presets'

type TabsVariant = 'segmented' | 'underline'

const TabsCtx = createContext<{ value: string | undefined; variant: TabsVariant }>({
  value: undefined,
  variant: 'segmented',
})

/**
 * Pestañas con indicador animado (`layoutId` compartido entre triggers). Funciona controlado
 * (`value` + `onValueChange`, p. ej. ligado a `?tab=` de la URL) o no controlado (`defaultValue`).
 */
export function Tabs({
  value,
  defaultValue,
  onValueChange,
  variant = 'segmented',
  className,
  ...props
}: ComponentProps<typeof TabsPrimitive.Root> & { variant?: TabsVariant }) {
  const [internal, setInternal] = useState(defaultValue)
  const current = value ?? internal
  return (
    <TabsCtx.Provider value={{ value: current, variant }}>
      <TabsPrimitive.Root
        data-slot="tabs"
        value={current}
        onValueChange={(v) => {
          if (value === undefined) setInternal(v)
          onValueChange?.(v)
        }}
        className={cn('flex flex-col gap-4', className)}
        {...props}
      />
    </TabsCtx.Provider>
  )
}

/** Lados con pestañas ocultas por el desplazamiento horizontal (para el degradado del borde). */
type Fade = 'none' | 'start' | 'end' | 'both'

function useOverflowFade(ref: React.RefObject<HTMLElement | null>, active: string | undefined) {
  const [fade, setFade] = useState<Fade>('none')
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => {
      const start = el.scrollLeft > 1
      const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 1
      setFade(start && end ? 'both' : start ? 'start' : end ? 'end' : 'none')
    }
    measure()
    el.addEventListener('scroll', measure, { passive: true })
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    ro?.observe(el)
    return () => {
      el.removeEventListener('scroll', measure)
      ro?.disconnect()
    }
  }, [ref])
  // La pestaña activa (por URL, clic o teclado) siempre queda a la vista.
  useEffect(() => {
    if (active === undefined) return
    // Solo en horizontal y dentro de la lista (scrollIntoView movería también la página).
    const list = ref.current
    const tab = list?.querySelector<HTMLElement>('[data-state="active"]')
    if (!list || !tab) return
    // La lista es `relative`: es el offsetParent de sus pestañas.
    const left = tab.offsetLeft
    const right = left + tab.offsetWidth
    if (left < list.scrollLeft) list.scrollLeft = left - 16
    else if (right > list.scrollLeft + list.clientWidth)
      list.scrollLeft = right - list.clientWidth + 16
  }, [ref, active])
  return fade
}

/**
 * Lista de pestañas. Si no caben (móvil), se desplaza en horizontal y el borde con pestañas
 * ocultas se desvanece: así se nota que hay más (antes la última quedaba cortada sin aviso).
 */
export function TabsList({ className, ...props }: ComponentProps<typeof TabsPrimitive.List>) {
  const { variant, value } = useContext(TabsCtx)
  const id = useId()
  const ref = useRef<HTMLDivElement>(null)
  const fade = useOverflowFade(ref, value)
  return (
    <LayoutGroup id={id}>
      <TabsPrimitive.List
        ref={ref}
        data-slot="tabs-list"
        data-fade={fade}
        className={cn(
          'relative inline-flex w-fit max-w-full items-center overflow-x-auto overscroll-x-contain [scrollbar-width:none]',
          'data-[fade=end]:[mask-image:linear-gradient(to_right,#000_calc(100%-2.5rem),transparent)]',
          'data-[fade=start]:[mask-image:linear-gradient(to_left,#000_calc(100%-2.5rem),transparent)]',
          'data-[fade=both]:[mask-image:linear-gradient(to_right,transparent,#000_2.5rem,#000_calc(100%-2.5rem),transparent)]',
          variant === 'segmented' && 'h-10 gap-0.5 rounded-xl bg-muted p-1',
          variant === 'underline' && 'h-11 w-full gap-1 border-b',
          className,
        )}
        {...props}
      />
    </LayoutGroup>
  )
}

export function TabsTrigger({
  className,
  children,
  value,
  ...props
}: ComponentProps<typeof TabsPrimitive.Trigger>) {
  const ctx = useContext(TabsCtx)
  const active = ctx.value === value
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      value={value}
      className={cn(
        'relative inline-flex h-full shrink-0 items-center justify-center gap-2 whitespace-nowrap px-3 font-medium text-muted-foreground text-sm outline-none',
        'transition-colors duration-200 hover:text-foreground data-[state=active]:text-foreground',
        'focus-visible:ring-[3px] focus-visible:ring-ring/30 disabled:pointer-events-none disabled:opacity-50',
        "[&_svg:not([class*='size-'])]:size-4",
        ctx.variant === 'segmented' && 'rounded-lg',
        ctx.variant === 'underline' && 'rounded-t-md',
        className,
      )}
      {...props}
    >
      {active && (
        <m.span
          layoutId="tabs-indicator"
          aria-hidden="true"
          transition={spring.snappy}
          className={cn(
            'absolute',
            ctx.variant === 'segmented' && 'inset-0 rounded-lg bg-card shadow-sm dark:bg-accent',
            ctx.variant === 'underline' && 'inset-x-1 -bottom-px h-0.5 rounded-full bg-primary',
          )}
        />
      )}
      <span className="relative z-10 inline-flex items-center gap-2">{children}</span>
    </TabsPrimitive.Trigger>
  )
}

export function TabsContent({ className, ...props }: ComponentProps<typeof TabsPrimitive.Content>) {
  return (
    <TabsPrimitive.Content
      data-slot="tabs-content"
      className={cn('flex-1 outline-none data-[state=active]:animate-fade-in', className)}
      {...props}
    />
  )
}
