import type { LeadChannel, Message } from '@inmobiliaria/contracts'
import { useInfiniteQuery } from '@tanstack/react-query'
import { useVirtualizer } from '@tanstack/react-virtual'
import { Loader2 } from 'lucide-react'
import { useReducedMotion } from 'motion/react'
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Skeleton } from '@/components/ui/skeleton'
import {
  ConversationDivider,
  type DividerText,
  dividerText,
  threadConversations,
} from '@/features/inbox/messages/conversation-divider'
import { groupAlbums } from '@/features/inbox/messages/group'
import { AlbumBubble, RichBubble } from '@/features/inbox/messages/rich-bubble'
import { APP_TIMEZONE } from '@/features/properties/format'
import { messagesInfiniteQuery } from '../queries'
import { useThreadJump } from './use-thread-jump'

const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: APP_TIMEZONE })
const dayLabel = new Intl.DateTimeFormat('es-CO', {
  timeZone: APP_TIMEZONE,
  weekday: 'long',
  day: 'numeric',
  month: 'long',
})

function separatorLabel(iso: string): string {
  const key = dayKey.format(new Date(iso))
  const today = dayKey.format(new Date())
  const yesterday = dayKey.format(new Date(Date.now() - 86_400_000))
  if (key === today) return 'Hoy'
  if (key === yesterday) return 'Ayer'
  const label = dayLabel.format(new Date(iso))
  return label.charAt(0).toUpperCase() + label.slice(1)
}

export function ThreadSkeleton() {
  return (
    <div className="grid flex-1 content-end gap-3 p-4" aria-hidden="true">
      <Skeleton className="h-12 w-3/5 rounded-2xl" />
      <Skeleton className="ml-auto h-16 w-2/3 rounded-2xl" />
      <Skeleton className="h-10 w-1/2 rounded-2xl" />
      <Skeleton className="ml-auto h-12 w-3/5 rounded-2xl" />
    </div>
  )
}

type Row =
  | { kind: 'head'; key: string }
  | { kind: 'day'; key: string; label: string }
  | { kind: 'conv'; key: string; text: DividerText }
  | { kind: 'msg'; key: string; msg: Message; day: string; continued?: boolean }
  | { kind: 'album'; key: string; items: Message[]; msg: Message; day: string }

/** Alto mínimo reservado al final para el indicador «Empleado IA está…». */
const FOOTER_SPACE = 44

/** Alto estimado de cada fila (se mide al pintarla; solo afecta a la barra de desplazamiento). */
const estimate = (row: Row | undefined) =>
  row?.kind === 'album'
    ? 300
    : row?.kind === 'msg'
      ? row.msg.media
        ? 220
        : 76
      : row?.kind === 'conv'
        ? 64
        : 40

/**
 * Historial de la conversación VIRTUALIZADO: solo se pintan las burbujas visibles (+8 por
 * lado), así una conversación de miles de mensajes se desplaza igual que una de diez. Carga los
 * anteriores al acercarse al inicio (cursor `before`) y conserva la posición visual al
 * anteponerlos (`anchorTo: 'end'`); si el usuario está abajo, sigue a los nuevos
 * (`followOnAppend`). El día visible flota arriba mientras se desplaza. Es el hilo del
 * CONTACTO (sus conversaciones, de la más vieja a la vigente) con un separador entre ellas.
 */
export function MessageThread({
  conversationId,
  channel,
  footer,
}: {
  conversationId: string
  channel: LeadChannel
  /**
   * Bajo el último mensaje (Bandeja: «Empleado IA está pensando…» o «escribiendo…» del
   * cliente). Al aparecer, si se estaba al final, la vista baja para mostrarlo.
   */
  footer?: ReactNode
}) {
  const reduce = useReducedMotion()
  const query = useInfiniteQuery(messagesInfiniteQuery(conversationId))
  const { data, hasNextPage, isFetchingNextPage, fetchNextPage, isPending } = query
  const scroller = useRef<HTMLElement>(null)
  const initialized = useRef(false)
  const ready = useRef(false)
  // Mensajes posteriores a la primera carga: solo esos animan su entrada y se anuncian.
  const baseline = useRef<string | null>(null)

  const messages = useMemo(
    () => (data ? [...data.pages].reverse().flatMap((p) => p.items) : []),
    [data],
  )
  const rows = useMemo(() => {
    const out: Row[] = [{ kind: 'head', key: 'head' }]
    const convs = threadConversations(data?.pages)
    let lastDay = ''
    let label = ''
    let prev: Message | null = null
    // En un grupo, el autor anterior (nombre y avatar solo en el primero de una seguidilla).
    let prevAuthor: string | null = null
    // Fotos/videos en ráfaga del mismo autor → un álbum (cuadrícula 2×2 con «+N»).
    for (const item of groupAlbums(messages)) {
      const msg = item.kind === 'album' ? item.items[0] : item.msg
      if (!msg) continue
      // Cambia la conversación del contacto → separador «cerrada… · nueva…».
      if (prev && prev.conversationId !== msg.conversationId) {
        const text = dividerText(prev, convs.get(prev.conversationId), msg)
        out.push({ kind: 'conv', key: `conv-${msg.conversationId}`, text })
      }
      prev = item.kind === 'album' ? (item.items.at(-1) ?? msg) : msg
      const day = dayKey.format(new Date(msg.createdAt))
      if (day !== lastDay) {
        label = separatorLabel(msg.createdAt)
        out.push({ kind: 'day', key: `day-${day}`, label })
        lastDay = day
        prevAuthor = null
      }
      const author = msg.role === 'system' ? null : (msg.groupAuthor?.key ?? null)
      const continued = item.kind === 'msg' && author !== null && author === prevAuthor
      prevAuthor = item.kind === 'album' ? null : author
      out.push(
        item.kind === 'album'
          ? { kind: 'album', key: item.key, items: item.items, msg, day: label }
          : { kind: 'msg', key: msg.id, msg, day: label, continued },
      )
    }
    return out
  }, [messages, data?.pages])

  // Alto real del indicador (uno o dos: el cliente escribiendo y el Empleado IA).
  const [footerHeight, setFooterHeight] = useState(0)
  const footerRef = useCallback((el: HTMLLIElement | null) => {
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setFooterHeight(Math.ceil(el.offsetHeight) + 12))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: (i) => estimate(rows[i]),
    getItemKey: (i) => rows[i]?.key ?? i,
    overscan: 8,
    gap: 6,
    paddingStart: 8,
    // Con el indicador bajo el último mensaje, la lista le reserva su alto al final (así el
    // ancla al final de la lista virtual también lo muestra entero).
    paddingEnd: footer ? 16 + Math.max(footerHeight, FOOTER_SPACE) : 16,
    anchorTo: 'end',
    followOnAppend: reduce ? 'auto' : 'smooth',
    scrollEndThreshold: 120,
  })

  const newest = messages.at(-1)
  if (newest && baseline.current === null) baseline.current = newest.createdAt

  // Primer render: al final.
  useLayoutEffect(() => {
    if (initialized.current || rows.length <= 1) return
    virtualizer.scrollToIndex(rows.length - 1, { align: 'end' })
    initialized.current = true
  }, [rows.length, virtualizer])

  // El indicador bajo el último mensaje se ve sin desplazarse (si se estaba al final).
  const footerShown = Boolean(footer)
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el || !footerShown) return
    // «Al final» contando el espacio que se acaba de reservar para el indicador.
    const reserved = Math.max(footerHeight, FOOTER_SPACE)
    if (el.scrollHeight - el.scrollTop - el.clientHeight >= 160 + reserved) return
    const bottom = () => {
      el.scrollTop = el.scrollHeight
    }
    bottom()
    // La lista virtual vuelve a medir en el siguiente cuadro: se repite para no dejarlo cortado.
    const raf = requestAnimationFrame(() => requestAnimationFrame(bottom))
    return () => cancelAnimationFrame(raf)
  }, [footerShown, footerHeight])

  // Mensaje propio ("Enviando…"): siempre al final, aunque se estuviera leyendo más arriba.
  const newestId = newest?.id
  useEffect(() => {
    if (newestId?.startsWith('pending-')) virtualizer.scrollToEnd()
  }, [newestId, virtualizer])

  // Al acercarse al inicio se cargan los mensajes anteriores (scroll infinito hacia arriba). Solo
  // después de haber llegado al final la primera vez: antes de aplicarse ese desplazamiento la
  // lista "está arriba" y pediría páginas de más (y el ancla quedaría a mitad del historial).
  if (initialized.current && !ready.current && virtualizer.isAtEnd()) ready.current = true
  const firstVisible = virtualizer.range?.startIndex ?? 0
  const canLoadOlder = ready.current
  useEffect(() => {
    if (!canLoadOlder || !hasNextPage || isFetchingNextPage) return
    if (firstVisible <= 3) void fetchNextPage()
  }, [canLoadOlder, firstVisible, hasNextPage, isFetchingNextPage, fetchNextPage])

  // Saltar a un resultado de la búsqueda dentro del chat (bandeja).
  const jumped = useThreadJump({
    conversationId,
    indexOf: (id) => rows.findIndex((r) => r.kind === 'msg' && r.msg.id === id),
    scrollToIndex: (i) => virtualizer.scrollToIndex(i, { align: 'center' }),
    hasOlder: !!hasNextPage,
    loadingOlder: isFetchingNextPage,
    loadOlder: () => void fetchNextPage(),
  })

  if (isPending) return <ThreadSkeleton />

  const items = virtualizer.getVirtualItems()
  const top = rows[firstVisible]
  const floatingDay =
    virtualizer.isScrolling && (top?.kind === 'msg' || top?.kind === 'album') ? top.day : null
  const live = newest && baseline.current && newest.createdAt > baseline.current ? newest : null

  return (
    <section
      ref={scroller}
      className="relative flex-1 overflow-y-auto overscroll-contain bg-muted/25 outline-none [overflow-anchor:none] focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2"
      aria-label="Mensajes de la conversación"
      // Historial con desplazamiento propio: se recorre con el teclado (WCAG 2.1.1).
      // biome-ignore lint/a11y/noNoninteractiveTabindex: contenedor desplazable
      tabIndex={0}
    >
      {floatingDay && (
        <div className="pointer-events-none sticky top-2 z-10 flex h-0 justify-center">
          <span className="h-fit rounded-full bg-card/90 px-3 py-0.5 font-medium text-muted-foreground text-xs shadow-xs backdrop-blur">
            {floatingDay}
          </span>
        </div>
      )}
      {messages.length === 0 ? (
        <p className="py-10 text-center text-muted-foreground text-sm">Aún no hay mensajes.</p>
      ) : (
        <ol className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
          {footer && (
            <li ref={footerRef} className="absolute bottom-3 left-0 w-full px-3 sm:px-4">
              {footer}
            </li>
          )}
          {items.map((item) => {
            const row = rows[item.index]
            if (!row) return null
            return (
              <li
                key={item.key}
                data-index={item.index}
                ref={virtualizer.measureElement}
                className="absolute top-0 left-0 w-full px-3 data-[jumped]:animate-pulse sm:px-4"
                data-jumped={row.kind === 'msg' && row.msg.id === jumped ? '' : undefined}
                style={{ transform: `translateY(${item.start}px)` }}
              >
                {row.kind === 'head' ? (
                  <ThreadStart
                    hasMore={!!hasNextPage}
                    loading={isFetchingNextPage}
                    onLoad={() => void fetchNextPage()}
                  />
                ) : row.kind === 'conv' ? (
                  <ConversationDivider text={row.text} />
                ) : row.kind === 'day' ? (
                  <div className="flex justify-center py-2">
                    <span className="rounded-full bg-card/90 px-3 py-0.5 font-medium text-muted-foreground text-xs shadow-xs">
                      {row.label}
                    </span>
                  </div>
                ) : row.kind === 'album' ? (
                  <AlbumBubble
                    items={row.items}
                    animate={!reduce && row.items.includes(live as Message)}
                  />
                ) : (
                  <RichBubble
                    msg={row.msg}
                    channel={channel}
                    continued={row.continued}
                    animate={!reduce && (row.msg === live || row.msg.id.startsWith('pending-'))}
                  />
                )}
              </li>
            )
          })}
        </ol>
      )}
      {/* La lista se recicla al desplazarse: lo nuevo se anuncia aquí, no por la lista. */}
      <p className="sr-only" aria-live="polite">
        {live && live.role === 'user' ? `Nuevo mensaje del cliente: ${live.content}` : ''}
      </p>
    </section>
  )
}

function ThreadStart({
  hasMore,
  loading,
  onLoad,
}: {
  hasMore: boolean
  loading: boolean
  onLoad: () => void
}) {
  if (!hasMore) {
    return (
      <p className="py-2 text-center text-muted-foreground text-xs">Inicio de la conversación</p>
    )
  }
  return (
    <div className="flex justify-center py-2 text-muted-foreground text-xs">
      {loading ? (
        <Loader2 className="size-4 animate-spin" aria-label="Cargando mensajes anteriores" />
      ) : (
        <button type="button" className="rounded-full px-3 py-1 hover:bg-accent" onClick={onLoad}>
          Ver mensajes anteriores
        </button>
      )}
    </div>
  )
}
