import type { Message } from '@inmobiliaria/contracts'
import { Check, CheckCheck, Clock3, Inbox, Pencil, TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { formatDateTime } from '@/features/properties/format'
import type { MessageDialog } from './context'
import { HistoryList } from './history-list'
import { removedLabel } from './trace-parts'
import { useMessageActions } from './use-message-actions'

/*
 * Ventanas de un mensaje, UNA por hilo (las abre el chevrón, el clic derecho o el
 * teclado): confirmar eliminar para mí / para todos, «Info del mensaje» (enviado, entregado y
 * leído con su hora, como WhatsApp) e historial completo.
 */

function Row({
  icon,
  label,
  at,
}: {
  icon: ReactNode
  label: string
  at: string | null | undefined
}) {
  return (
    <li className="flex items-center justify-between gap-3 rounded-xl border bg-muted/40 px-3 py-2.5 text-sm">
      <span className="flex items-center gap-2 font-medium">
        {icon}
        {label}
      </span>
      <span className="text-muted-foreground tabular-nums">{at ? formatDateTime(at) : '—'}</span>
    </li>
  )
}

function InfoBody({ msg }: { msg: Message }) {
  const outgoing = msg.role === 'assistant'
  const status = msg.deliveryStatus
  return (
    <ul className="grid gap-2">
      {outgoing ? (
        <>
          <Row
            icon={<Check className="size-4 text-muted-foreground" />}
            label="Enviado"
            at={
              msg.sentAt ??
              (status && status !== 'pending' && status !== 'failed' ? msg.createdAt : null)
            }
          />
          <Row
            icon={<CheckCheck className="size-4 text-muted-foreground" />}
            label="Entregado"
            at={msg.deliveredAt ?? msg.readAt}
          />
          <Row icon={<CheckCheck className="size-4 text-info" />} label="Leído" at={msg.readAt} />
          {status === 'pending' && (
            <Row
              icon={<Clock3 className="size-4" />}
              label="Pendiente de envío"
              at={msg.createdAt}
            />
          )}
          {status === 'failed' && (
            <Row
              icon={<TriangleAlert className="size-4 text-destructive" />}
              label="No se entregó"
              at={msg.createdAt}
            />
          )}
        </>
      ) : (
        <Row
          icon={<Inbox className="size-4 text-muted-foreground" />}
          label="Recibido"
          at={msg.createdAt}
        />
      )}
      {msg.editedAt && (
        <Row
          icon={<Pencil className="size-4 text-muted-foreground" />}
          label="Editado"
          at={msg.editedAt}
        />
      )}
      {msg.deletedAt && (
        <Row
          icon={<TriangleAlert className="size-4 text-destructive" />}
          label={removedLabel(msg)}
          at={msg.deletedAt}
        />
      )}
    </ul>
  )
}

export function MessageDialogs({
  dialog,
  onClose,
}: {
  dialog: MessageDialog | null
  onClose: () => void
}) {
  const conversationId = dialog?.msg.conversationId ?? ''
  const actions = useMessageActions(conversationId)
  const del = dialog?.kind === 'delete' ? dialog : null
  return (
    <>
      <ConfirmDialog
        open={!!del}
        onOpenChange={(o) => !o && onClose()}
        title={del?.scope === 'everyone' ? '¿Eliminar para todos?' : '¿Eliminar para mí?'}
        description={
          del?.scope === 'everyone'
            ? 'Se borra también en el WhatsApp del cliente. En el CRM queda con la etiqueta «Eliminado para todos» y su contenido, para trazabilidad.'
            : 'Se oculta del hilo con una marca que el equipo puede expandir; un administrador lo restaura. En WhatsApp no cambia nada.'
        }
        confirmLabel="Eliminar"
        destructive
        loading={actions.remove.isPending}
        onConfirm={() =>
          del && actions.remove.mutate({ id: del.msg.id, scope: del.scope }, { onSettled: onClose })
        }
      />
      <Dialog
        open={dialog?.kind === 'info' || dialog?.kind === 'history'}
        onOpenChange={(o) => !o && onClose()}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {dialog?.kind === 'info' ? 'Info del mensaje' : 'Historial del mensaje'}
            </DialogTitle>
            <DialogDescription>
              {dialog?.kind === 'info'
                ? 'Cuándo lo confirmó el canal, cuándo llegó y cuándo se leyó.'
                : 'Versiones y cambios, con quién y cuándo. Lo ve todo el equipo.'}
            </DialogDescription>
          </DialogHeader>
          {dialog?.kind === 'info' && <InfoBody msg={dialog.msg} />}
          {dialog?.kind === 'history' && <HistoryList msg={dialog.msg} />}
        </DialogContent>
      </Dialog>
    </>
  )
}
