import {
  type CopilotHistoryEntry,
  INBOX_MEDIA_SETTINGS_DEFAULTS,
  type Message,
} from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { lazy, type ReactNode, Suspense, useMemo, useState } from 'react'
import { useSession } from '@/features/auth/session'
import {
  lightboxIndex,
  type ThreadActions,
  ThreadActionsProvider,
  type ViewerItem,
} from '../messages/context'
import { inboxSettingsQuery } from '../messages/thread-provider'

const MediaViewer = lazy(() => import('../messages/media-viewer'))

/*
 * El hilo del copiloto usa las MISMAS piezas de la Bandeja (foto con «Ver foto» según
 * Configuración › Bandeja, visor con zoom y flechas, reproductor de notas de voz). Este proveedor
 * les da lo único que necesitan: los ajustes y el visor. Es de SOLO LECTURA: sin responder,
 * reenviar, editar, destacar ni seleccionar (el historial es inmutable, A7).
 */

const noop = () => undefined
const NO_SELECTION = { ids: new Set<string>(), items: [], toggle: noop, clear: noop }

export function CopilotViewerProvider({ children }: { children: ReactNode }) {
  const session = useSession()
  const settings = useQuery(inboxSettingsQuery)
  const [viewer, setViewer] = useState<{ items: ViewerItem[]; index: number } | null>(null)
  const actions = useMemo<ThreadActions>(
    () => ({
      conversationId: '',
      provider: null,
      canWrite: false,
      canModerate: false,
      userId: session?.user.id ?? null,
      isAdmin: session?.user.role === 'admin',
      settings: settings.data?.settings ?? INBOX_MEDIA_SETTINGS_DEFAULTS,
      onReply: noop,
      onEdit: noop,
      onForward: noop,
      openViewer: (items, index) => setViewer({ items, index: lightboxIndex(items, index) }),
      openDialog: noop,
      selection: NO_SELECTION,
    }),
    [session?.user.id, session?.user.role, settings.data],
  )
  return (
    <ThreadActionsProvider value={actions}>
      {children}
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
    </ThreadActionsProvider>
  )
}

type Msg = Extract<CopilotHistoryEntry, { type: 'message' }>

/**
 * Un mensaje del copiloto con la forma de un mensaje de la Bandeja, para reutilizar sus cuerpos
 * (`ImageBody`, `AlbumGrid`, visor). Solo lo que esas piezas leen: tipo, multimedia y hora.
 */
export function asInboxMessage(
  m: Pick<Msg, 'id' | 'at' | 'direction' | 'kind' | 'media'>,
): Message {
  return {
    id: m.id,
    conversationId: m.id,
    role: m.direction === 'out' ? 'assistant' : 'user',
    content: '',
    whatsappMessageId: null,
    tokensUsed: 0,
    createdAt: m.at,
    kind: m.kind === 'voice' ? 'voice' : m.kind,
    media: m.media,
  }
}
