import { Moon, Sun } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { Button } from '@/components/ui/button'
import { SimpleTooltip } from '@/components/ui/tooltip'
import { useTheme } from '@/lib/theme'
import { cn } from '@/lib/utils'

/** Alterna claro/oscuro con revelación circular desde el botón y giro del icono. */
export function ThemeToggle({ className }: { className?: string }) {
  const { resolvedTheme, toggle } = useTheme()
  const dark = resolvedTheme === 'dark'
  const label = dark ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'
  return (
    <SimpleTooltip label={label} side="bottom">
      <Button
        variant="ghost"
        size="icon"
        aria-label={label}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          toggle({ origin: { x: r.left + r.width / 2, y: r.top + r.height / 2 } })
        }}
        className={cn('overflow-hidden', className)}
      >
        <AnimatePresence mode="popLayout" initial={false}>
          <m.span
            key={dark ? 'moon' : 'sun'}
            initial={{ y: 18, rotate: -90, opacity: 0 }}
            animate={{ y: 0, rotate: 0, opacity: 1 }}
            exit={{ y: -18, rotate: 90, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 420, damping: 26 }}
            className="flex"
          >
            {dark ? <Moon className="size-[1.125rem]" /> : <Sun className="size-[1.125rem]" />}
          </m.span>
        </AnimatePresence>
      </Button>
    </SimpleTooltip>
  )
}
