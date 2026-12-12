import {
  INBOX_MEDIA_SETTINGS_DEFAULTS,
  type InboxItem,
  inboxMediaSettingsViewSchema,
  type Message,
  type MessagingProvider,
} from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { createContext, lazy, type ReactNode, Suspense, useContext, useMemo, useState } from 'react'
import { useSession } from '@/features/auth/session'
import { usePermissions } from '@/features/auth/use-permissions'
import { api } from '@/lib/api-client'
import {
  lightboxIndex,
  type MessageDialog,
  type Selection,
  type ThreadActions,
  ThreadActionsProvider,
  type ViewerItem,
} from './context'
import { ForwardDialog } from './forward-dialog'
import { MessageDialogs } from './message-dialogs'

const MediaViewer = lazy(() => import('./media-viewer'))

/*
 * Estado compartido de una conversación abierta en la Bandeja: vía y capacidades,
 * ajustes de Configuración › Bandeja (`GET /v1/inbox/media-settings`, todos los roles), respuesta
 * citada o edición en curso (las usa el compositor), reenviar y el visor de multimedia.
 */

export interface ComposerState {
  replyTo: Message | null
  editing: Message | null
  setReplyTo: (m: Message | null) => void
  setEditing: (m: Message | null) => void
}

const ComposerCtx = createContext<ComposerState | null>(null)
export const useComposerState = () => useContext(ComposerCtx)

export const inboxSettingsQuery = {
  queryKey: ['inbox', 'media-settings'] as const,
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    api.get('/v1/inbox/media-settings', { schema: inboxMediaSettingsViewSchema, signal }),
  staleTime: 5 * 60_000,
}

/** Vía de la conversación: la activa del número (WhatsApp) o el canal (Instagram/Messenger). */
export function providerOf(item: InboxItem): MessagingProvider | null {
  if (item.lead.channel === 'whatsapp') return item.route?.provider ?? null
  return item.lead.channel
}

export function InboxThreadProvider({
  item,
  canWrite,
  group = false,
  children,
}: {
  item: InboxItem
  canWrite: boolean
  /** Chat de un GRUPO (sin vía de cliente: solo texto y citas). */
  group?: boolean
  children: ReactNode
}) {
  const session = useSession()
  const { can } = usePermissions()
  const settings = useQuery(inboxSettingsQuery)
  const [replyTo, setReplyTo] = useState<Message | null>(null)
  const [editing, setEditing] = useState<Message | null>(null)
  const [forward, setForward] = useState<Message[] | null>(null)
  const [viewer, setViewer] = useState<{ items: ViewerItem[]; index: number } | null>(null)
  // Ventanas del mensaje (info, historial, confirmar eliminar) y selección múltiple.
  const [dialog, setDialog] = useState<MessageDialog | null>(null)
  const [picked, setPicked] = useState<ReadonlyMap<string, Message>>(new Map())
  const selection = useMemo<Selection>(
    () => ({
      ids: new Set(picked.keys()),
      items: [...picked.values()],
      toggle: (m) =>
        setPicked((prev) => {
          const next = new Map(prev)
          if (next.has(m.id)) next.delete(m.id)
          else next.set(m.id, m)
          return next
        }),
      clear: () => setPicked(new Map()),
    }),
    [picked],
  )

  const actions = useMemo<ThreadActions>(
    () => ({
      conversationId: item.conversationId,
      provider: providerOf(item),
      group,
      canWrite,
      canModerate: can('conversations:moderate'),
      userId: session?.user.id ?? null,
      isAdmin: session?.user.role === 'admin',
      settings: settings.data?.settings ?? INBOX_MEDIA_SETTINGS_DEFAULTS,
      onReply: (m) => {
        setEditing(null)
        setReplyTo(m)
      },
      onEdit: (m) => {
        setReplyTo(null)
        setEditing(m)
      },
      onForward: (m) => setForward(Array.isArray(m) ? m : [m]),
      openViewer: (items, index) => setViewer({ items, index: lightboxIndex(items, index) }),
      openDialog: setDialog,
      selection,
    }),
    [item, group, canWrite, can, session?.user.id, session?.user.role, settings.data, selection],
  )
  const composer = useMemo(() => ({ replyTo, editing, setReplyTo, setEditing }), [replyTo, editing])

  return (
    <ThreadActionsProvider value={actions}>
      <ComposerCtx.Provider value={composer}>
        {children}
        {forward && <ForwardDialog msgs={forward} onClose={() => setForward(null)} />}
        <MessageDialogs dialog={dialog} onClose={() => setDialog(null)} />
        {viewer && (
          <Suspense fallback={null}>
            <MediaViewer
              items={viewer.items}
              index={viewer.index}
              onIndexChange={(index) => setViewer((v) => (v ? { ...v, index } : v))}
              onClose={() => setViewer(null)}
            />
          </Suspense>
        )}
      </ComposerCtx.Provider>
    </ThreadActionsProvider>
  )
}
