import type { PropertyListItem } from '@inmobiliaria/contracts'
import { Link } from '@tanstack/react-router'
import { Star } from 'lucide-react'
import { m } from 'motion/react'
import type { Ref } from 'react'
import { ActionContextMenu, ActionDropdownMenu } from '@/components/ui/action-menu'
import { TableCell } from '@/components/ui/table'
import { PROPERTY_TYPE_LABELS } from '@/lib/labels'
import { IMAGE_SIZES } from '@/lib/responsive-image'
import { listItem } from '@/motion/presets'
import { displayPrice, propertyCompleteness } from '../completeness'
import { formatCOP, formatRelative } from '../format'
import { coverImageOf } from '../media'
import { usePropertyActions } from '../use-property-actions'
import { ModerationBadge } from './moderation-notice'
import { CompletenessRing, CoverImage, operationLabel, PropertyStatusBadge } from './property-bits'
import { PropertyMenuButton } from './property-menu-button'

/**
 * Fila de la vista de tabla. «⋯» al final y clic derecho / pulsación larga en toda la
 * fila con el MISMO menú que la tarjeta y la ficha (`usePropertyActions`).
 */
export function PropertyTableRow({
  property: p,
  ref,
}: {
  property: PropertyListItem
  /** Lo pasa `AnimatePresence mode="popLayout"` para medir la fila al salir. */
  ref?: Ref<HTMLTableRowElement>
}) {
  const price = displayPrice(p)
  const { entries, dialog } = usePropertyActions(p, { surface: 'list' })
  return (
    <>
      <ActionContextMenu entries={entries}>
        <m.tr
          ref={ref}
          layout="position"
          variants={listItem}
          initial="hidden"
          animate="visible"
          exit="exit"
          className="group border-b transition-colors hover:bg-muted/50 data-[state=open]:bg-accent"
        >
          <TableCell>
            <div className="flex items-center gap-3">
              <CoverImage
                image={coverImageOf(p)}
                sizes={IMAGE_SIZES.tableThumb}
                alt=""
                className="size-12 shrink-0 rounded-lg"
              />
              <div className="grid min-w-0">
                <Link
                  to="/properties/$id"
                  params={{ id: p.id }}
                  className="flex items-center gap-1.5 truncate font-medium hover:text-primary hover:underline focus-visible:underline focus-visible:outline-none"
                >
                  {p.isFeatured && (
                    <Star
                      className="size-3.5 shrink-0 fill-gold text-gold"
                      aria-label="Destacada"
                    />
                  )}
                  <span className="truncate">{p.title}</span>
                </Link>
                <span className="text-muted-foreground text-xs">
                  {p.propertyCode ?? 'Sin código'} · {PROPERTY_TYPE_LABELS[p.propertyType]}
                </span>
              </div>
            </div>
          </TableCell>
          <TableCell className="text-muted-foreground">{operationLabel(p)}</TableCell>
          <TableCell className="font-medium tabular-nums">
            {price.value ? formatCOP(price.value) : '—'}
            {price.suffix && <span className="text-muted-foreground text-xs"> {price.suffix}</span>}
          </TableCell>
          <TableCell className="text-muted-foreground">
            {[p.zone, p.city].filter(Boolean).join(', ')}
          </TableCell>
          <TableCell>
            <div className="flex flex-wrap gap-1.5">
              <PropertyStatusBadge status={p.status} />
              <ModerationBadge moderation={p.moderation} />
            </div>
          </TableCell>
          <TableCell className="text-center">
            <CompletenessRing result={propertyCompleteness(p)} size={26} />
          </TableCell>
          <TableCell className="tabular-nums">{p.viewCount}</TableCell>
          <TableCell className="text-muted-foreground">{formatRelative(p.updatedAt)}</TableCell>
          <TableCell>
            <ActionDropdownMenu
              entries={entries}
              trigger={<PropertyMenuButton propertyTitle={p.title} />}
            />
          </TableCell>
        </m.tr>
      </ActionContextMenu>
      {dialog}
    </>
  )
}
