import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import {
  arrayMove,
  rectSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/* Rejilla ordenable por arrastre (ratón, táctil y teclado) con anuncios para lectores. */

const announcements = {
  onDragStart: () => 'Elemento tomado.',
  onDragOver: ({ over }: { over: { id: string | number } | null }) =>
    over ? 'Sobre una nueva posición.' : 'Fuera de la lista.',
  onDragEnd: ({ over }: { over: { id: string | number } | null }) =>
    over ? 'Elemento soltado en su nueva posición.' : 'Movimiento cancelado.',
  onDragCancel: () => 'Movimiento cancelado.',
}

export function SortableGrid({
  ids,
  onReorder,
  disabled,
  label,
  className,
  children,
}: {
  ids: string[]
  onReorder: (ids: string[]) => void
  disabled?: boolean
  label: string
  /** Columnas de la rejilla (por defecto 2 / 3 / 4). */
  className?: string
  children: ReactNode
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (disabled || !over || active.id === over.id) return
    const from = ids.indexOf(String(active.id))
    const to = ids.indexOf(String(over.id))
    if (from >= 0 && to >= 0) onReorder(arrayMove(ids, from, to))
  }
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={onDragEnd}
      accessibility={{
        announcements,
        screenReaderInstructions: {
          draggable:
            'Para reordenar, presiona espacio o Enter, usa las flechas para mover y espacio o Enter para soltar. Escape cancela.',
        },
      }}
    >
      <SortableContext items={ids} strategy={rectSortingStrategy}>
        <ul
          className={cn('grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4', className)}
          aria-label={label}
        >
          {children}
        </ul>
      </SortableContext>
    </DndContext>
  )
}

export type DragHandle = (label: string) => ReactNode

export function SortableTile({
  id,
  disabled,
  label,
  children,
}: {
  id: string
  disabled?: boolean
  label: string
  children: (handle: DragHandle) => ReactNode
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
    disabled,
  })
  const handle: DragHandle = (name) => (
    <button
      type="button"
      {...attributes}
      {...listeners}
      aria-label={`Mover ${name}`}
      className="flex size-8 cursor-grab touch-none items-center justify-center rounded-md bg-black/45 text-white hover:bg-black/65 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white active:cursor-grabbing"
    >
      <GripVertical className="size-4" />
    </button>
  )
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      aria-label={label}
      className={cn(
        'group relative aspect-[4/3] overflow-hidden rounded-xl border bg-muted',
        isDragging && 'z-10 scale-[1.04] shadow-xl ring-2 ring-primary/50',
      )}
    >
      {children(handle)}
    </li>
  )
}
