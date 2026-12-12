import { Link, type LinkProps } from '@tanstack/react-router'
import { ExternalLink, FolderOpen } from 'lucide-react'
import type { ReactNode } from 'react'
import { RowActionsMenu } from '@/components/shared/row-actions-menu'
import { ActionContextMenu, tidyEntries } from '@/components/ui/action-menu'
import { cn } from '@/lib/utils'

/*
 * Fila de un widget del tablero: un enlace al detalle con el MISMO menú del panel (el «⋯»
 * visible, el clic derecho y la pulsación larga / tecla de menú abren «Abrir» y «Abrir en otra
 * pestaña»). El «⋯» va por encima del enlace, así que no lo activa.
 */
export function MenuLink({
  link,
  label,
  className,
  children,
}: {
  link: LinkProps
  /** Nombre accesible del «⋯»: «Acciones de <quién>». */
  label: string
  className?: string
  children: ReactNode
}) {
  const entries = tidyEntries([
    {
      type: 'item',
      id: 'open',
      icon: <FolderOpen />,
      label: 'Abrir',
      render: (content) => <Link {...link}>{content}</Link>,
    },
    {
      type: 'item',
      id: 'open-tab',
      icon: <ExternalLink />,
      label: 'Abrir en otra pestaña',
      render: (content) => (
        <Link {...link} target="_blank">
          {content}
        </Link>
      ),
    },
  ])
  return (
    <ActionContextMenu entries={entries}>
      <div className="relative">
        <Link {...link} className={cn(className, 'pr-10')}>
          {children}
        </Link>
        <RowActionsMenu
          entries={entries}
          label={label}
          className="absolute top-1/2 right-1 size-7 -translate-y-1/2"
        />
      </div>
    </ActionContextMenu>
  )
}
