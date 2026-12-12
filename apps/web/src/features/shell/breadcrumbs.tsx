import { Link, useMatches } from '@tanstack/react-router'
import { ChevronRight } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { Fragment } from 'react'
import { type NavPath, navLabel } from './nav-items'

interface Crumb {
  label: string
  to?: NavPath
}

/** Migas de pan a partir de `staticData.crumb` / `parent` / `section` de la ruta activa. */
export function Breadcrumbs() {
  const crumbs = useMatches({
    select: (matches): Crumb[] => {
      const leaf = [...matches].reverse().find((mt) => mt.staticData.crumb)
      if (!leaf?.staticData.crumb) return []
      const items: Crumb[] = []
      const { parent, section } = leaf.staticData
      if (section) items.push({ label: section })
      if (parent) items.push({ label: navLabel(parent), to: parent })
      items.push({ label: leaf.staticData.crumb })
      return items
    },
    structuralSharing: true,
  })

  return (
    <nav aria-label="Ruta de navegación" className="min-w-0">
      <ol className="flex min-w-0 items-center gap-1.5 text-sm">
        <AnimatePresence mode="popLayout" initial={false}>
          {crumbs.map((c, i) => {
            const last = i === crumbs.length - 1
            return (
              <Fragment key={c.to ?? c.label}>
                {i > 0 && (
                  <m.li
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    aria-hidden="true"
                    className="text-muted-foreground/60"
                  >
                    <ChevronRight className="size-3.5" />
                  </m.li>
                )}
                <m.li
                  initial={{ opacity: 0, x: -6 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 6 }}
                  transition={{ duration: 0.2 }}
                  className="min-w-0"
                >
                  {c.to && !last ? (
                    <Link
                      to={c.to}
                      className="truncate text-muted-foreground transition-colors hover:text-foreground"
                    >
                      {c.label}
                    </Link>
                  ) : (
                    <span
                      className="block truncate font-medium text-foreground"
                      aria-current={last ? 'page' : undefined}
                    >
                      {c.label}
                    </span>
                  )}
                </m.li>
              </Fragment>
            )
          })}
        </AnimatePresence>
      </ol>
    </nav>
  )
}
