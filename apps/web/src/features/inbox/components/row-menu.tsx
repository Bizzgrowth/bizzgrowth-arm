import type { InboxItem } from '@inmobiliaria/contracts'
import { ChevronDown } from 'lucide-react'
import { memo } from 'react'
import { ActionContextMenu, ActionDropdownMenu } from '@/components/ui/action-menu'
import { cn } from '@/lib/utils'
import { InboxRow } from './inbox-row'
import { useChatActions } from './use-chat-actions'

/*
 * Fila de la bandeja con su menú (la flechita de WhatsApp Web y el mismo menú por tres
 * vías): la flechita al pasar el mouse o con Tab, el clic derecho propio (sin el del navegador)
 * y la pulsación larga en táctil o la tecla Menú / Mayús+F10 con la fila enfocada. Las tres
 * pintan las MISMAS entradas de `useChatActions` (una sola lista, mismo orden).
 */

export const ChatRow = memo(function ChatRow({
  item,
  selected,
  onOpen,
  onOpenProfile,
}: {
  item: InboxItem
  selected: boolean
  onOpen: (item: InboxItem) => void
  onOpenProfile?: (item: InboxItem) => void
}) {
  const { entries, dialog } = useChatActions(item, { onOpen, onOpenProfile })
  return (
    <>
      <ActionContextMenu entries={entries}>
        {/* Con el menú abierto (clic derecho o flechita) la fila queda resaltada: se ve a qué chat
            aplica la acción, como en WhatsApp Web. */}
        <div className="group/row relative rounded-xl data-[state=open]:bg-accent/70 has-[button[aria-haspopup=menu][data-state=open]]:bg-accent/70">
          <InboxRow item={item} selected={selected} onOpen={onOpen} />
          <ActionDropdownMenu
            entries={entries}
            trigger={
              <button
                type="button"
                aria-label="Opciones del chat"
                className={cn(
                  'absolute right-2 bottom-2 flex size-6 items-center justify-center rounded-md bg-card text-muted-foreground shadow-xs outline-none',
                  'opacity-0 transition-opacity duration-150 group-hover/row:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/50 data-[state=open]:opacity-100',
                  'pointer-coarse:hidden',
                )}
              >
                <ChevronDown className="size-4" />
              </button>
            }
          />
        </div>
      </ActionContextMenu>
      {dialog}
    </>
  )
})
