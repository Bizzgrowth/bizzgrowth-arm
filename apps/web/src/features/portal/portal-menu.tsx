import { Building2, Menu, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { Island, useStaticRender } from '@/public-app/static-render'
import {
  isCurrent,
  navHref,
  PARTNER_LABEL,
  PARTNER_PATH,
  PORTAL_NAV,
  type PortalPage,
} from './portal-nav'

/** Id fijo (no `useId`): la isla debe pintar el mismo HTML en el build y en el navegador. */
const PANEL_ID = 'portal-menu'
const LG = '(min-width: 64rem)'

/**
 * Menú ☰ del portal en móvil y tableta (desde `lg` los enlaces están en la cabecera).
 * Patrón «disclosure»: `aria-expanded` + `aria-controls`; al abrir, el foco va al primer enlace;
 * Escape o un toque fuera lo cierran y el foco vuelve al botón.
 */
export function PortalMenuButton({
  overlay = false,
  page,
}: {
  overlay?: boolean
  page?: PortalPage
}) {
  const [open, setOpen] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    panelRef.current?.querySelector('a')?.focus()
    const close = (restoreFocus: boolean) => {
      setOpen(false)
      if (restoreFocus) buttonRef.current?.focus()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close(true)
    }
    const onPointer = (e: PointerEvent) => {
      const t = e.target as Node
      if (!panelRef.current?.contains(t) && !buttonRef.current?.contains(t)) close(false)
    }
    // Al pasar a escritorio el menú ya está en la cabecera.
    const wide = window.matchMedia?.(LG)
    const onWide = () => wide?.matches && close(false)
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointer)
    wide?.addEventListener('change', onWide)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointer)
      wide?.removeEventListener('change', onWide)
    }
  }, [open])

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label="Menú"
        aria-expanded={open}
        aria-controls={PANEL_ID}
        onClick={() => setOpen((o) => !o)}
        className={cn(
          buttonVariants({ variant: 'ghost', size: 'icon' }),
          'lg:hidden',
          overlay && 'text-white hover:bg-white/15 hover:text-white',
        )}
      >
        {open ? <X className="size-5" /> : <Menu className="size-5" />}
      </button>
      {open && (
        <div
          ref={panelRef}
          id={PANEL_ID}
          className="absolute inset-x-0 top-full px-4 pt-2 sm:px-6 lg:hidden"
        >
          <nav
            aria-label="Menú principal"
            data-state="open"
            className="anim-pop ml-auto grid max-w-sm gap-1 rounded-2xl border bg-popover p-2 text-popover-foreground shadow-xl"
          >
            <ul className="grid">
              {PORTAL_NAV.map((item) => {
                const href = navHref(item, page)
                const current = isCurrent(item, page)
                return (
                  <li key={item.key}>
                    <a
                      href={href}
                      aria-current={current ? 'page' : undefined}
                      onClick={() => {
                        setOpen(false)
                      }}
                      className={cn(
                        'flex h-12 items-center rounded-xl px-4 font-medium text-base outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/30',
                        current && 'bg-accent',
                      )}
                    >
                      {item.label}
                    </a>
                  </li>
                )
              })}
            </ul>
            {/* Último y destacado: inmobiliarias que quieren publicar (sin cuenta ni precios). */}
            <a href={PARTNER_PATH} className={buttonVariants({ variant: 'outline', size: 'lg' })}>
              <Building2 className="size-5" aria-hidden="true" />
              {PARTNER_LABEL}
            </a>
          </nav>
        </div>
      )}
    </>
  )
}

/** En el HTML estático es la isla `portal-menu`; en el panel (SPA), el botón directo. */
export function PortalMenu(props: { overlay?: boolean; page?: PortalPage }) {
  const isStatic = useStaticRender()
  if (isStatic) {
    return (
      <Island
        name="portal-menu"
        props={{
          ...(props.overlay ? { overlay: true } : {}),
          ...(props.page ? { page: props.page } : {}),
        }}
      />
    )
  }
  return <PortalMenuButton {...props} />
}
