import type { ContactProfile, InboxItem } from '@inmobiliaria/contracts'
import {
  Archive,
  ArchiveRestore,
  Ban,
  CircleDot,
  type LucideIcon,
  Pin,
  PinOff,
  ShieldCheck,
  Tags,
  Trash2,
} from 'lucide-react'
import { forwardRef, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { useArchive, useMarkUnread, usePin } from '../tools-api'
import { LabelPicker } from './label-picker'
import { useChatDialogs } from './use-chat-dialogs'

/*
 * Acciones del chat en el perfil, como WhatsApp: fijar, archivar, marcar como no leído
 * (personales; cualquier rol), etiquetas, bloquear y eliminar (solo quien responde chats; la API
 * aplica la misma regla). Bloquear y eliminar piden confirmación y explican qué pasa (las
 * mismas confirmaciones que el menú de la fila, `use-chat-dialogs.tsx`).
 */

type RowProps = {
  icon: LucideIcon
  children: ReactNode
  danger?: boolean
  onClick?: () => void
  disabled?: boolean
}

const ActionRow = forwardRef<HTMLButtonElement, RowProps>(function ActionRow(
  { icon: Icon, children, danger, onClick, disabled, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      disabled={disabled}
      {...rest}
      className={cn(
        'flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm outline-none transition-colors duration-150',
        'hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-60',
        danger ? 'text-destructive' : 'text-foreground',
      )}
    >
      <Icon className="size-4.5 shrink-0" aria-hidden="true" />
      <span className="flex-1">{children}</span>
    </button>
  )
})

export function ContactActions({
  item,
  profile,
  canWrite,
  onDeleted,
}: {
  item: InboxItem
  profile: ContactProfile | undefined
  canWrite: boolean
  onDeleted: () => void
}) {
  const pin = usePin()
  const archive = useArchive()
  const unread = useMarkUnread()
  const chat = useChatDialogs(item, { profile, onDeleted })
  const id = item.conversationId
  const blocked = item.blocked || !!profile?.blocked

  return (
    <div className="grid gap-0.5">
      <ActionRow
        icon={item.pinned ? PinOff : Pin}
        disabled={pin.isPending}
        onClick={() => pin.mutate({ id, pinned: !item.pinned })}
      >
        {item.pinned ? 'Desfijar chat' : 'Fijar chat'}
      </ActionRow>
      <ActionRow
        icon={item.archived ? ArchiveRestore : Archive}
        onClick={() => archive.mutate({ id, archived: !item.archived })}
      >
        {item.archived ? 'Desarchivar chat' : 'Archivar chat'}
      </ActionRow>
      {!item.unread && (
        <ActionRow
          icon={CircleDot}
          disabled={unread.isPending}
          onClick={() => unread.mutate({ id })}
        >
          Marcar como no leído
        </ActionRow>
      )}
      {canWrite && (
        <>
          <LabelPicker item={item} trigger={<ActionRow icon={Tags}>Etiquetas</ActionRow>} />
          <ActionRow
            icon={blocked ? ShieldCheck : Ban}
            danger={!blocked}
            disabled={chat.blockPending}
            onClick={() => (blocked ? chat.unblock() : chat.askBlock())}
          >
            {blocked ? 'Desbloquear contacto' : 'Bloquear contacto'}
          </ActionRow>
          <ActionRow icon={Trash2} danger onClick={chat.askDelete}>
            Eliminar chat
          </ActionRow>
        </>
      )}

      {chat.dialog}
    </div>
  )
}
