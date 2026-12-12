import { Moon, Sun } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTheme } from '@/lib/theme'
import { Island, useStaticRender } from '@/public-app/static-render'

/** Botón claro/oscuro (lo hidrata la isla `theme-toggle` en las páginas estáticas). */
export function ThemeToggleButton({ className }: { className?: string }) {
  const { resolvedTheme, toggle } = useTheme()
  const dark = resolvedTheme === 'dark'
  return (
    <Button
      variant="ghost"
      size="icon"
      className={className}
      aria-label={dark ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect()
        toggle({ origin: { x: r.left + r.width / 2, y: r.top + r.height / 2 } })
      }}
    >
      {dark ? <Moon className="size-[1.125rem]" /> : <Sun className="size-[1.125rem]" />}
    </Button>
  )
}

/**
 * Claro/oscuro de las páginas públicas. Propio (sin tooltip ni motion del shell del panel): el portal
 * público no carga código del CRM. En el HTML estático es una isla.
 */
export function PublicThemeToggle({ className }: { className?: string }) {
  const isStatic = useStaticRender()
  if (isStatic) return <Island name="theme-toggle" props={className ? { className } : undefined} />
  return <ThemeToggleButton className={className} />
}
