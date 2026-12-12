import type { Message } from '@inmobiliaria/contracts'
import { Ban, EyeOff, Lock, RotateCcw, TriangleAlert } from 'lucide-react'
import { type ReactNode, useRef, useState } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { formatTime } from '@/features/properties/format'
import { cn } from '@/lib/utils'
import { useThreadActions } from './context'
import { HistoryList } from './history-list'
import { useMessageActions } from './use-message-actions'

/*
 * Trazabilidad en la burbuja (decisión del usuario: «así evitamos perder algo importante o
 * saber por qué se borró»):
 *  - Eliminado: el contenido SIGUE visible con su etiqueta («Eliminado por el cliente», «desde
 *    el celular», «para todos por <asesor>») y la hora.
 *  - Oculto «para mí»: marca discreta «Mensaje oculto por <asesor>» que se expande.
 *  - Editado: etiqueta «Editado»; al pasar el mouse (o con un toque) muestra el historial.
 *  - No entregado: «No se entregó · Reintentar».
 */

export function removedLabel(msg: Message): string {
  if (msg.deletedVia === 'customer' || (!msg.deletedVia && msg.deletedBy === 'customer')) {
    return 'El cliente eliminó este mensaje'
  }
  if (msg.deletedVia === 'crm') {
    return msg.deletedByName
      ? `Eliminado para todos por ${msg.deletedByName}`
      : 'Eliminado para todos'
  }
  return 'Eliminado desde el celular'
}

/** Contenido retenido por Configuración › Bandeja («quién ve lo eliminado»). */
export function WithheldBody() {
  return (
    <p className="flex items-center gap-1.5 pr-6 italic opacity-75">
      <Lock className="size-3.5" aria-hidden="true" />
      Contenido visible solo para quien la inmobiliaria autorizó
    </p>
  )
}

/**
 * Fila apagada y colapsada (sin fondo de color, borde punteado) que reemplaza a la burbuja de un
 * mensaje oculto «para mí» o eliminado para todos; «Ver» muestra el contenido para consulta.
 */
function CollapsedMarker({
  icon,
  label,
  at,
  mine,
  open,
  onToggle,
  children,
}: {
  icon: ReactNode
  label: string
  at: string | null | undefined
  mine: boolean
  open: boolean
  onToggle: () => void
  children?: ReactNode
}) {
  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-2 text-muted-foreground text-xs',
        mine && 'justify-end',
      )}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="inline-flex items-center gap-1.5 rounded-full border border-dashed bg-card/90 px-3 py-1 transition hover:bg-accent"
      >
        {icon}
        {label} · {formatTime(at)}
        <span className="font-medium text-primary">{open ? 'Ocultar' : 'Ver'}</span>
      </button>
      {children}
    </div>
  )
}

/** Marca de un mensaje oculto «para mí»: se expande para verlo; el admin lo restaura. */
export function HiddenMarker({
  msg,
  mine,
  open,
  onToggle,
}: {
  msg: Message
  mine: boolean
  open: boolean
  onToggle: () => void
}) {
  const ctx = useThreadActions()
  const actions = useMessageActions(msg.conversationId)
  return (
    <CollapsedMarker
      icon={<EyeOff className="size-3.5" aria-hidden="true" />}
      label={`Mensaje oculto${msg.hiddenByName ? ` por ${msg.hiddenByName}` : ''}`}
      at={msg.hiddenAt}
      mine={mine}
      open={open}
      onToggle={onToggle}
    >
      {ctx?.canModerate && (
        <button
          type="button"
          onClick={() => actions.restore.mutate(msg.id)}
          disabled={actions.restore.isPending}
          className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
        >
          <RotateCcw className="size-3" /> Restaurar
        </button>
      )}
    </CollapsedMarker>
  )
}

/**
 * un mensaje eliminado para todos (CRM, celular del negocio o cliente) no se ve como uno
 * normal: queda esta fila apagada con quién y por dónde, y «Ver» muestra el original atenuado.
 */
export function RemovedMarker({
  msg,
  mine,
  open,
  onToggle,
}: {
  msg: Message
  mine: boolean
  open: boolean
  onToggle: () => void
}) {
  return (
    <CollapsedMarker
      icon={<Ban className="size-3.5" aria-hidden="true" />}
      label={removedLabel(msg)}
      at={msg.deletedAt}
      mine={mine}
      open={open}
      onToggle={onToggle}
    />
  )
}

/** «Editado» con el historial al pasar el mouse (y con un toque en táctil o Enter). */
export function EditedBadge({ msg }: { msg: Message }) {
  const [open, setOpen] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const later = (v: boolean, ms: number) => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setOpen(v), ms)
  }
  const hover = {
    onPointerEnter: (e: { pointerType: string }) => e.pointerType === 'mouse' && later(true, 250),
    onPointerLeave: (e: { pointerType: string }) => e.pointerType === 'mouse' && later(false, 200),
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        {...hover}
        className="underline decoration-dotted underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label="Editado: ver la versión anterior"
      >
        Editado
      </PopoverTrigger>
      <PopoverContent
        {...hover}
        side="top"
        className="w-80 p-3"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <p className="mb-2 font-medium text-sm">Historial de ediciones</p>
        <HistoryList msg={msg} compact />
      </PopoverContent>
    </Popover>
  )
}

/** «No se entregó · Reintentar» bajo un mensaje propio fallido. */
export function FailedRow({ msg }: { msg: Message }) {
  const ctx = useThreadActions()
  const actions = useMessageActions(msg.conversationId)
  if (msg.deliveryStatus !== 'failed' || msg.role !== 'assistant' || !msg.senderUserId) return null
  return (
    <p className="mt-1 flex items-center justify-end gap-1.5 text-destructive text-xs">
      <TriangleAlert className="size-3.5" aria-hidden="true" />
      No se entregó
      {ctx?.canWrite && !msg.deletedAt && (
        <button
          type="button"
          onClick={() => actions.retry.mutate(msg.id)}
          disabled={actions.retry.isPending}
          className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
        >
          <RotateCcw className="size-3" /> Reintentar
        </button>
      )}
    </p>
  )
}
