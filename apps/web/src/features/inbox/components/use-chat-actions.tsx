import type { InboxItem } from '@inmobiliaria/contracts'
import {
  Archive,
  ArchiveRestore,
  Ban,
  CheckCircle2,
  CircleDot,
  MailOpen,
  MessageSquareText,
  Pin,
  PinOff,
  ShieldCheck,
  Tags,
  Trash2,
  UserRound,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { type ActionMenuEntry, tidyEntries } from '@/components/ui/action-menu'
import { usePermissions } from '@/features/auth/use-permissions'
import { useMarkRead } from '../mutations'
import { useArchive, useMarkUnread, usePin } from '../tools-api'
import { useChatDialogs } from './use-chat-dialogs'

/*
 * Acciones de un chat de la bandeja: FUENTE ÚNICA del menú de la fila, que se abre por
 * tres vías con las mismas entradas y el mismo orden (el usuario: «hasta 3 formas de hacer
 * algo»): la flechita al pasar el mouse o con Tab, el clic derecho y la pulsación larga en
 * táctil o la tecla Menú / Mayús+F10 con la fila enfocada. Patrón de `FRONTEND.md` › «Menús de
 * acciones». Paridad con la API (`route-policies-inbox.ts`): fijar, archivar y leído / no leído
 * = `conversations:read` (estados personales, cualquier rol); etiquetas, bloquear y eliminar =
 * `conversations:write`. No hay «silenciar» en la API: no se ofrece.
 */

export function useChatActions(
  item: InboxItem,
  {
    onOpen,
    onOpenProfile,
  }: {
    onOpen: (item: InboxItem) => void
    onOpenProfile?: (item: InboxItem) => void
  },
): { entries: ActionMenuEntry[]; dialog: ReactNode } {
  const { can } = usePermissions()
  const canWrite = can('conversations:write')
  // «Marcar como resuelta» (la escalación que mantiene el chat como escalado).
  const canResolve = item.escalated && can('escalations:manage')
  const pin = usePin()
  const archive = useArchive()
  const unread = useMarkUnread()
  const read = useMarkRead()
  const chat = useChatDialogs(item)
  const id = item.conversationId
  const icon = (I: typeof Pin) => <I aria-hidden="true" />

  const entries = tidyEntries([
    {
      type: 'item',
      id: 'open',
      label: 'Abrir chat',
      icon: icon(MessageSquareText),
      onSelect: () => onOpen(item),
    },
    !!onOpenProfile && {
      type: 'item',
      id: 'profile',
      label: 'Ver perfil del contacto',
      icon: icon(UserRound),
      onSelect: () => onOpenProfile(item),
    },
    { type: 'separator', id: 's1' },
    {
      type: 'item',
      id: 'archive',
      label: item.archived ? 'Desarchivar chat' : 'Archivar chat',
      icon: icon(item.archived ? ArchiveRestore : Archive),
      onSelect: () => archive.mutate({ id, archived: !item.archived }),
    },
    {
      type: 'item',
      id: 'pin',
      label: item.pinned ? 'Desfijar chat' : 'Fijar chat',
      icon: icon(item.pinned ? PinOff : Pin),
      onSelect: () => pin.mutate({ id, pinned: !item.pinned }),
    },
    item.unread
      ? {
          type: 'item',
          id: 'read',
          label: 'Marcar como leído',
          icon: icon(MailOpen),
          onSelect: () => read.mutate(item),
        }
      : {
          type: 'item',
          id: 'unread',
          label: 'Marcar como no leído',
          icon: icon(CircleDot),
          onSelect: () => unread.mutate({ id }),
        },
    canResolve && {
      type: 'item',
      id: 'resolve',
      label: 'Marcar como resuelta',
      icon: icon(CheckCircle2),
      onSelect: chat.openResolve,
    },
    canWrite && {
      type: 'item',
      id: 'labels',
      label: 'Etiquetas…',
      icon: icon(Tags),
      onSelect: chat.openLabels,
    },
    { type: 'separator', id: 's2' },
    canWrite &&
      (item.blocked
        ? {
            type: 'item',
            id: 'unblock',
            label: 'Desbloquear contacto',
            icon: icon(ShieldCheck),
            disabled: chat.blockPending,
            onSelect: chat.unblock,
          }
        : {
            type: 'item',
            id: 'block',
            label: 'Bloquear contacto',
            icon: icon(Ban),
            destructive: true,
            onSelect: chat.askBlock,
          }),
    canWrite && {
      type: 'item',
      id: 'delete',
      label: 'Eliminar chat',
      icon: icon(Trash2),
      destructive: true,
      onSelect: chat.askDelete,
    },
  ])
  return { entries, dialog: chat.dialog }
}
