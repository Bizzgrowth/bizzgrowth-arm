import type { InboxItem } from '@inmobiliaria/contracts'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { MessagesSquare, PlugZap, UsersRound } from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { EmployeeIaIcon } from '@/components/shared/employee-ia-icon'

import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { useSession } from '@/features/auth/session'
import { usePermissions } from '@/features/auth/use-permissions'
import { usePageVisible } from '@/lib/use-page-visible'
import { cn } from '@/lib/utils'
import { forgetChat, isGone, useChatGone } from '../gone'
import { groupsQuery } from '../groups/api'
import { leadLabel } from '../labels'
import { inboxSettingsQuery } from '../messages/thread-provider'
import { useMarkRead } from '../mutations'
import { findCachedItem, inboxCountsQuery, inboxItemQuery, inboxNumbersQuery } from '../queries'
import type { InboxSearch } from '../search'
import { labelsQuery } from '../tools-api'
import { useInboxRealtime } from '../use-inbox-realtime'
import { useMessageSound } from '../use-message-sound'
import { useMinWidth } from '../use-min-width'
import { LIST_LIMITS, PANEL_LIMITS, usePaneWidths } from '../use-pane-widths'
import { InboxConversation } from './inbox-conversation'
import { InboxFilters } from './inbox-filters'
import { InboxList } from './inbox-list'
import { InboxListHeader } from './inbox-list-header'
import { PaneSplitter } from './pane-splitter'
import { PendingChat, type PendingChatDraft } from './pending-chat'

/*
 * Bandeja de conversaciones ("como WhatsApp Web"):
 *   ≥ 1280 px  lista ⇆ chat ⇆ panel del contacto (perfil o búsqueda), con divisores
 *              redimensionables (arrastre, teclado, doble clic) recordados por usuario
 *   768–1279   lista ⇆ chat; el panel del contacto en una hoja lateral
 *   < 768      lista → chat → perfil, cada uno a pantalla completa con "Volver"
 * La conversación abierta vive en la URL (`?c=`): atrás/adelante y enlaces directos funcionan.
 * Perfil, búsqueda y "Nuevo chat" se cargan al abrirlos (chunks propios).
 * Una fila por contacto (si `?c=` es una conversación anterior, se cambia a la vigente) y,
 * para administradores, la vista «Copiloto» (`?v=copilot&cp=`), de solo lectura.
 */

const ContactPanel = lazy(() => import('./contact-panel'))
// Bandeja › Copiloto (solo administradores), en su propio chunk.
const CopilotChatList = lazy(() => import('../copilot/copilot-chat-list'))
const CopilotThread = lazy(() => import('../copilot/copilot-thread'))
// Bandeja › Grupos (grupos de WhatsApp de la línea), en su propio chunk.
const GroupList = lazy(() => import('../groups/group-list'))
const GroupConversation = lazy(() => import('../groups/group-conversation'))
const GroupPanel = lazy(() => import('../groups/group-panel'))
const ConversationSearch = lazy(() => import('./conversation-search'))
const NewChatDialog = lazy(() => import('./new-chat-dialog'))

type PanelMode = 'profile' | 'search'
const XL = 1280
const wideNow = () =>
  typeof window !== 'undefined' &&
  !!window.matchMedia &&
  window.matchMedia(`(min-width: ${XL}px)`).matches

export function InboxPage({
  search,
  onSearchChange,
}: {
  search: InboxSearch
  onSearchChange: (patch: Partial<InboxSearch>, opts?: { replace?: boolean }) => void
}) {
  const qc = useQueryClient()
  const { can } = usePermissions()
  const userId = useSession()?.user.id
  const canWrite = can('conversations:write')
  const md = useMinWidth(768)
  const xl = useMinWidth(XL)
  const panes = usePaneWidths(userId)
  const [panel, setPanel] = useState<PanelMode | null>(() => (wideNow() ? 'profile' : null))
  const [newChat, setNewChat] = useState(false)
  // Chat nuevo abierto sin mensaje (provisional: nada se registra hasta enviar el primero).
  const [pending, setPending] = useState<PendingChatDraft | null>(null)
  const { c: openId, v: view, cp, g, ...filters } = search
  // La vista del copiloto solo existe para quien puede verlo (si no, la Bandeja normal).
  const canCopilot = can('settings:manage')
  const copilotView = view === 'copilot' && canCopilot
  const copilotOpen = copilotView ? cp : undefined
  // «Grupos» solo si la inmobiliaria los muestra (Configuración › Bandeja).
  const showGroups = useQuery(inboxSettingsQuery).data?.settings.show_groups === true
  const groups = useQuery(groupsQuery(undefined, showGroups))
  const groupsUnread = groups.data?.items.filter((i) => i.unreadCount > 0).length ?? 0
  const groupsView = view === 'groups' && showGroups
  const groupOpen = groupsView ? g : undefined
  const counts = useQuery(inboxCountsQuery({ channel: search.channel, numberId: search.numberId }))
  // El aviso de la pestaña y el sonido son de todo el panel (`InboxAlerts`, en el marco de la app).
  const numbers = useQuery({ ...inboxNumbersQuery(), enabled: can('whatsapp:read') })
  const labels = useQuery(labelsQuery())
  const openChat = useCallback(
    (id: string) => {
      setPending(null)
      onSearchChange({ c: id })
    },
    [onSearchChange],
  )
  // Mismo interruptor que el del menú de la cuenta (una sola preferencia).
  const sound = useMessageSound(userId)
  const { status } = useInboxRealtime(openId, groupOpen)
  const open = useQuery({
    ...inboxItemQuery(openId ?? ''),
    enabled: !!openId,
    initialData: () => (openId ? findCachedItem(qc, openId) : undefined),
  })
  // El abierto respondió 404 (lo eliminaron por otro lado): no se sigue mostrando.
  const openGone = open.isError && isGone(open.error)
  const item = openId && !openGone && !copilotView && !groupsView ? open.data : undefined
  // `?c=` de una conversación anterior del contacto → la fila vigente (un chat por persona).
  const resolvedId = open.data?.conversationId
  useEffect(() => {
    if (openId && resolvedId && resolvedId !== openId) {
      onSearchChange({ c: resolvedId }, { replace: true })
    }
  }, [openId, resolvedId, onSearchChange])
  // En el celular, con un chat abierto, la burbuja del Asistente taparía los mensajes (WhatsApp
  // no tiene nada flotante ahí): se oculta mientras el chat está abierto (assistant.css).
  const chatFullScreen = !md && (!!openId || !!pending || !!copilotOpen || !!groupOpen)
  useEffect(() => {
    const root = document.documentElement
    if (chatFullScreen) root.dataset.inboxChatOpen = ''
    else delete root.dataset.inboxChatOpen
    return () => void delete root.dataset.inboxChatOpen
  }, [chatFullScreen])
  const hadItem = !!open.data
  // biome-ignore lint/correctness/useExhaustiveDependencies: solo cuando el abierto desaparece
  useEffect(() => {
    if (openId && openGone && hadItem) forgetChat(qc, openId, { notify: true })
  }, [openId, openGone])
  // Chat eliminado o que ya no existe (aquí, en el menú de la fila o por el tiempo real).
  useChatGone((id) => {
    if (id !== openId) return
    setPanel(null)
    onSearchChange({ c: undefined })
  })

  const markRead = useMarkRead()
  const markReadMutate = markRead.mutate
  // Leído solo si de verdad se está viendo: con la pestaña oculta lo nuevo queda sin leer (suma
  // en la pestaña y en la lista, y el cliente no ve ✓✓ azul) hasta que la persona vuelve.
  const pageVisible = usePageVisible()
  // biome-ignore lint/correctness/useExhaustiveDependencies: al abrir, al llegar algo y al volver
  useEffect(() => {
    if (item?.unread && pageVisible) markReadMutate(item)
  }, [item?.conversationId, item?.unread, pageVisible, markReadMutate])
  // En el móvil, cambiar de chat vuelve a mostrar el chat (no el perfil del anterior), salvo si
  // se abrió con «Ver perfil del contacto» (menú de la fila).
  const keepPanel = useRef(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: solo al cambiar de chat
  useEffect(() => {
    if (!md && !keepPanel.current) setPanel(null)
    keepPanel.current = false
  }, [openId])

  const openItem = useCallback((i: InboxItem) => openChat(i.conversationId), [openChat])
  const openIdRef = useRef(openId)
  openIdRef.current = openId
  const openProfile = useCallback(
    (i: InboxItem) => {
      keepPanel.current = i.conversationId !== openIdRef.current
      setPanel('profile')
      openChat(i.conversationId)
    },
    [openChat],
  )
  const noNumbers = numbers.isSuccess && numbers.data.length === 0
  const connect = can('whatsapp:manage') ? (
    <Button asChild>
      <Link to="/conectores" search={{ tab: 'channels' }}>
        <PlugZap /> Conecta un número de WhatsApp
      </Link>
    </Button>
  ) : (
    <p className="text-muted-foreground text-sm">
      Pide a un administrador que conecte un número en Conectores › Canales.
    </p>
  )
  const listWidth = xl ? panes.widths.list : Math.min(panes.widths.list, 400)
  const panelBody = (mobile: boolean) =>
    groupOpen && panel ? (
      <Suspense fallback={<div className="flex-1" />}>
        <GroupPanel conversationId={groupOpen} mobile={mobile} onClose={() => setPanel(null)} />
      </Suspense>
    ) : item && panel ? (
      <Suspense fallback={<div className="flex-1" />}>
        {panel === 'search' ? (
          <ConversationSearch
            conversationId={item.conversationId}
            onClose={() => setPanel(null)}
            mobile={mobile}
          />
        ) : (
          <ContactPanel
            item={item}
            canWrite={canWrite}
            mobile={mobile}
            onClose={() => setPanel(null)}
            onDeleted={() => {
              setPanel(null)
              onSearchChange({ c: undefined })
            }}
          />
        )}
      </Suspense>
    ) : null

  return (
    <div
      data-inbox
      className="flex h-[calc(100dvh-4rem)] min-h-[30rem] overflow-hidden bg-background"
    >
      <aside
        aria-label="Lista de conversaciones"
        data-inbox-list
        style={md ? { width: listWidth } : undefined}
        className={cn(
          'flex min-h-0 w-full flex-col bg-card/40 md:shrink-0',
          (openId || copilotOpen || groupOpen) && 'max-md:hidden',
        )}
      >
        <InboxListHeader
          live={status === 'open'}
          canWrite={canWrite}
          onNewChat={() => setNewChat(true)}
          sound={sound}
        />
        <InboxFilters
          search={search}
          counts={counts.data}
          numbers={numbers.data ?? []}
          labels={labels.data ?? []}
          onChange={onSearchChange}
          showCopilot={canCopilot}
          groups={showGroups ? { unread: groupsUnread } : null}
        />
        {groupsView ? (
          <Suspense fallback={<div className="flex-1" />}>
            <GroupList
              selected={groupOpen}
              q={search.q}
              onOpen={(id) => onSearchChange({ g: id })}
            />
          </Suspense>
        ) : copilotView ? (
          <Suspense fallback={<div className="flex-1" />}>
            <CopilotChatList
              selected={copilotOpen}
              q={search.q}
              onOpen={(chat) => onSearchChange({ cp: chat })}
            />
          </Suspense>
        ) : (
          <InboxList
            filters={filters}
            selectedId={openId}
            onOpen={openItem}
            onOpenProfile={openProfile}
            emptyAction={noNumbers ? connect : null}
          />
        )}
      </aside>
      {md && (
        <PaneSplitter
          label="Ancho de la lista de chats"
          value={listWidth}
          limits={xl ? LIST_LIMITS : { ...LIST_LIMITS, max: 400 }}
          side="before"
          onChange={(w) => panes.set('list', w)}
          onCommit={(w) => panes.commit('list', w)}
        />
      )}

      <div
        className={cn(
          'flex min-h-0 min-w-0 flex-1',
          !openId && !pending && !copilotOpen && !groupOpen && 'max-md:hidden',
        )}
      >
        {groupsView ? (
          groupOpen ? (
            !md && panel ? (
              panelBody(true)
            ) : (
              <Suspense fallback={<div className="flex-1" />}>
                <GroupConversation
                  key={groupOpen}
                  conversationId={groupOpen}
                  canWrite={canWrite}
                  onBack={() => onSearchChange({ g: undefined })}
                  onOpenPanel={() => setPanel('profile')}
                  panelOpen={xl && !!panel}
                  onClosePanel={() => setPanel(null)}
                />
              </Suspense>
            )
          ) : (
            <div className="flex flex-1 items-center justify-center bg-muted/20 px-4">
              <EmptyState
                icon={UsersRound}
                title="Elige un grupo"
                description="Los grupos de WhatsApp donde está tu línea, como en el celular: quién escribió, fotos, notas de voz y lo que atendió el copiloto. El Empleado IA no los lee."
              />
            </div>
          )
        ) : copilotView ? (
          copilotOpen ? (
            <Suspense fallback={<div className="flex-1" />}>
              <CopilotThread
                key={copilotOpen}
                chat={copilotOpen}
                onBack={() => onSearchChange({ cp: undefined })}
              />
            </Suspense>
          ) : (
            <div className="flex flex-1 items-center justify-center bg-muted/20 px-4">
              <EmptyState
                icon={EmployeeIaIcon}
                title="Elige un chat del copiloto"
                description="Verás lo que el equipo le pidió al copiloto por WhatsApp, sus respuestas y las propuestas con su estado. Solo lectura."
              />
            </div>
          )
        ) : pending ? (
          <PendingChat draft={pending} onCancel={() => setPending(null)} onCreated={openChat} />
        ) : !md && item && panel ? (
          panelBody(true)
        ) : item ? (
          <InboxConversation
            item={item}
            canWrite={canWrite}
            onBack={() => onSearchChange({ c: undefined })}
            onOpenPanel={setPanel}
            panelOpen={xl && !!panel}
            onClosePanel={() => setPanel(null)}
          />
        ) : (
          <div className="flex flex-1 items-center justify-center bg-muted/20">
            {openId && open.isError ? (
              <EmptyState
                icon={MessagesSquare}
                title="Esta conversación no está disponible"
                description="Puede que se haya cerrado, eliminado o que no tengas acceso."
                actions={
                  <Button variant="outline" onClick={() => onSearchChange({ c: undefined })}>
                    Volver a la bandeja
                  </Button>
                }
              />
            ) : (
              <EmptyState
                icon={MessagesSquare}
                title={noNumbers ? 'Conecta un canal para empezar' : 'Elige una conversación'}
                description={
                  noNumbers
                    ? 'Los chats de WhatsApp, Instagram y Messenger de tus clientes llegan aquí.'
                    : 'Verás el historial, si el Empleado IA está activo y podrás responder.'
                }
                actions={noNumbers ? connect : undefined}
              />
            )}
          </div>
        )}
      </div>

      {xl && (item || groupOpen) && panel && (
        <>
          <PaneSplitter
            label="Ancho del panel del contacto"
            value={panes.widths.panel}
            limits={PANEL_LIMITS}
            side="after"
            onChange={(w) => panes.set('panel', w)}
            onCommit={(w) => panes.commit('panel', w)}
          />
          <aside
            aria-label="Panel del contacto"
            className="flex min-h-0 shrink-0 flex-col bg-card/40"
            style={{ width: panes.widths.panel }}
          >
            {panelBody(false)}
          </aside>
        </>
      )}

      {md && !xl && (item || groupOpen) && (
        <Sheet open={!!panel} onOpenChange={(o) => !o && setPanel(null)}>
          <SheetContent
            side="right"
            // El panel trae su propio botón de cerrar (a la izquierda, como WhatsApp).
            className="flex flex-col gap-0 p-0 sm:max-w-md [&>[aria-label=Cerrar]]:hidden"
          >
            <SheetTitle className="sr-only">
              {groupOpen
                ? 'Información del grupo'
                : panel === 'search'
                  ? 'Buscar en el chat'
                  : `Perfil de ${item ? leadLabel(item) : ''}`}
            </SheetTitle>
            <SheetDescription className="sr-only">Panel del contacto</SheetDescription>
            {panelBody(false)}
          </SheetContent>
        </Sheet>
      )}

      {newChat && (
        <Suspense fallback={null}>
          <NewChatDialog
            open={newChat}
            onOpenChange={setNewChat}
            onOpened={openChat}
            onOpenPending={(d) => {
              onSearchChange({ c: undefined })
              setPending(d)
            }}
          />
        </Suspense>
      )}
    </div>
  )
}
