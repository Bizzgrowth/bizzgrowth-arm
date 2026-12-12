import type { ContactProfile, InboxItem } from '@inmobiliaria/contracts'
import { type ReactNode, useState } from 'react'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { ResolveChatDialog } from '@/features/escalations/components/resolve-dialogs'
import { useBlock, useDeleteChat } from '../tools-api'
import { LabelsDialog } from './label-picker'

/*
 * Confirmaciones de las acciones de un chat (bloquear, eliminar) y el diálogo de
 * etiquetas: UNA sola fuente para el perfil (`contact-actions.tsx`) y el menú de la fila de la
 * bandeja (flechita, clic derecho, pulsación larga y teclado). Mismo texto, misma lógica.
 */

export function blockExplanation(item: InboxItem, p: ContactProfile | undefined): string {
  const crm =
    'Sus mensajes nuevos no llegarán a la bandeja ni al Empleado IA y nadie del equipo podrá escribirle hasta desbloquearlo.'
  const scope = p?.blockScope ?? (item.lead.channel === 'whatsapp' ? 'provider' : 'crm')
  if (scope === 'crm') {
    return `${crm} Instagram y Messenger no permiten bloquear por su API: hazlo también desde la app si quieres que no pueda escribirte.`
  }
  return `También se bloquea en WhatsApp (no podrá escribirte ni ver tu foto o estado). ${crm}`
}

type Ask = 'block' | 'delete' | 'labels' | 'resolve' | null

export function useChatDialogs(
  item: InboxItem,
  { profile, onDeleted }: { profile?: ContactProfile | undefined; onDeleted?: () => void } = {},
): {
  askBlock: () => void
  askDelete: () => void
  openLabels: () => void
  openResolve: () => void
  unblock: () => void
  blockPending: boolean
  dialog: ReactNode
} {
  const block = useBlock()
  const del = useDeleteChat()
  const [ask, setAsk] = useState<Ask>(null)
  const id = item.conversationId
  const toggle = (which: Exclude<Ask, null>) => (o: boolean) => setAsk(o ? which : null)

  const dialog = (
    <>
      <ConfirmDialog
        open={ask === 'block'}
        onOpenChange={toggle('block')}
        title="¿Bloquear este contacto?"
        description={blockExplanation(item, profile)}
        confirmLabel="Bloquear"
        destructive
        loading={block.isPending}
        reason={{ label: 'Motivo (opcional, solo lo ve el equipo)', maxLength: 300 }}
        onConfirm={(reason) =>
          block.mutate({ id, blocked: true, reason }, { onSettled: () => setAsk(null) })
        }
      />
      <ConfirmDialog
        open={ask === 'delete'}
        onOpenChange={toggle('delete')}
        title="¿Eliminar este chat?"
        description="Desaparece de la bandeja para todo el equipo y queda registrado. Un administrador puede recuperarlo. No borra los datos del cliente: para eso está la solicitud de supresión (Ley 1581) en su ficha."
        confirmLabel="Eliminar chat"
        destructive
        loading={del.isPending}
        onConfirm={() =>
          del.mutate(id, {
            onSuccess: () => onDeleted?.(),
            onSettled: () => setAsk(null),
          })
        }
      />
      {ask === 'labels' && <LabelsDialog item={item} open onOpenChange={toggle('labels')} />}
      {ask === 'resolve' && (
        <ResolveChatDialog
          leadId={item.lead.id}
          conversationId={item.conversationId}
          botPaused={item.botPaused}
          open
          onOpenChange={toggle('resolve')}
        />
      )}
    </>
  )

  return {
    askBlock: () => setAsk('block'),
    askDelete: () => setAsk('delete'),
    openLabels: () => setAsk('labels'),
    openResolve: () => setAsk('resolve'),
    unblock: () => block.mutate({ id, blocked: false }),
    blockPending: block.isPending,
    dialog,
  }
}
