import type { CopilotHistoryEntry } from '@inmobiliaria/contracts'
import { useInfiniteQuery } from '@tanstack/react-query'
import { ArrowLeft, Loader2, Lock, MessagesSquare, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { QueryErrorState } from '@/components/shared/query-error-state'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { SimpleTooltip } from '@/components/ui/tooltip'
import { ThreadSkeleton } from '@/features/leads/components/message-thread'
import { isGone } from '../gone'
import { copilotThreadQuery } from './api'
import { CopilotMessageRow, CopilotTraceRow } from './copilot-bubbles'
import { CopilotCallCard } from './copilot-call-card'
import { CopilotAvatar, TeamBadge } from './copilot-chat-list'
import { PersonAvatar, PersonFacts } from './copilot-person'
import { CopilotProposalCard } from './copilot-proposal-card'
import { CopilotViewerProvider } from './copilot-viewer'
import { cap, dayFmt, dayKey } from './format'

/*
 * Hilo de SOLO LECTURA de un chat del copiloto, con la lectura de un chat de clientes
 * de la Bandeja (regla E5): cabecera con la persona (foto o iniciales, celular enmascarado, nivel,
 * usuario del equipo, conectada) o el grupo; separadores de fecha; pedidos con el autor, fotos con
 * el visor y notas de voz con reproductor y transcripción (copilot-bubbles.tsx); las respuestas del
 * copiloto; las propuestas como tarjeta rica (copilot-proposal-card.tsx) y bajo cada pedido la
 * TRAZA DE LA IA plegada. Los intentos de quien no está autorizado se ven como «intento ignorado»
 * (nunca hubo texto). Sin compositor ni acciones: el historial es inmutable (A7, E1).
 * Las llamadas de WhatsApp como tarjeta (copilot-call-card.tsx) y sus pedidos «en llamada».
 */

const OVERLAY = '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]'

type Row = { day: string } | { entry: CopilotHistoryEntry; first: boolean }

/** Autor de un pedido (para juntar la tanda de una persona como en un grupo de WhatsApp). */
const authorKey = (e: CopilotHistoryEntry) =>
  e.type === 'message' && e.direction === 'in' && !e.ignored
    ? (e.author?.memberId ?? e.author?.name ?? e.who ?? '?')
    : null

export default function CopilotThread({ chat, onBack }: { chat: string; onBack: () => void }) {
  const query = useInfiniteQuery(copilotThreadQuery(chat))
  const { data, hasNextPage, isFetchingNextPage, fetchNextPage } = query
  const scroller = useRef<HTMLDivElement>(null)
  const info = data?.pages[0]?.chat
  const rows = useMemo(() => {
    const entries = data ? [...data.pages].reverse().flatMap((p) => p.items) : []
    const out: Row[] = []
    let last = ''
    let prevAuthor: string | null = null
    for (const e of entries) {
      const d = dayKey.format(new Date(e.at))
      if (d !== last) {
        out.push({ day: cap(dayFmt.format(new Date(e.at))) })
        last = d
        prevAuthor = null
      }
      const author = authorKey(e)
      out.push({ entry: e, first: author === null || author !== prevAuthor })
      prevAuthor = author
    }
    return out
  }, [data])
  // Esc cierra el chat (como uno de clientes), salvo que haya una ventana o menú abiertos.
  const back = useRef(onBack)
  back.current = onBack
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector(OVERLAY)) return
      e.preventDefault()
      back.current()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
  // Al abrir (y al cambiar de chat): al final, como un chat.
  const firstLoad = useRef<string | null>(null)
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el || !data || firstLoad.current === chat) return
    el.scrollTop = el.scrollHeight
    firstLoad.current = chat
  }, [chat, data])

  return (
    <CopilotViewerProvider>
      <section
        aria-label={`Copiloto: ${info?.title ?? 'chat'}`}
        className="flex min-h-0 min-w-0 flex-1 flex-col"
      >
        <header className="flex items-center gap-2 border-b bg-card/80 px-2 py-2 backdrop-blur sm:gap-3 sm:px-4">
          <Button
            variant="ghost"
            size="icon"
            className="shrink-0 md:hidden"
            onClick={onBack}
            aria-label="Volver a la lista"
          >
            <ArrowLeft />
          </Button>
          <span className="flex shrink-0">
            {info?.person ? (
              <PersonAvatar person={info.person} />
            ) : (
              <CopilotAvatar kind={info?.kind ?? 'direct'} />
            )}
          </span>
          <span className="grid min-w-0 flex-1 gap-0.5">
            <span className="flex min-w-0 items-center gap-2">
              <span className="truncate font-display font-semibold leading-tight">
                {info?.title ?? 'Copiloto'}
              </span>
              <TeamBadge className="max-sm:hidden" />
            </span>
            {info?.person ? (
              <PersonFacts person={info.person} />
            ) : (
              <span className="truncate text-muted-foreground text-xs">
                {info?.kind === 'group' ? 'Grupo de WhatsApp' : 'Chat directo'}
                {info && info.people.length > 0 ? ` · ${info.people.join(', ')}` : ''}
              </span>
            )}
          </span>
          <SimpleTooltip label="Cerrar (Esc)">
            <Button
              variant="ghost"
              size="icon"
              className="shrink-0 max-md:hidden"
              onClick={onBack}
              aria-label="Cerrar chat del copiloto"
            >
              <X />
            </Button>
          </SimpleTooltip>
        </header>

        {query.isPending ? (
          <ThreadSkeleton />
        ) : query.isError ? (
          <div className="flex flex-1 items-center justify-center">
            {isGone(query.error) ? (
              <EmptyState
                icon={MessagesSquare}
                title="Este chat del copiloto no está disponible"
                description="Puede que ya no exista o que se haya borrado por antigüedad (90 días)."
              />
            ) : (
              <QueryErrorState error={query.error} onRetry={() => void query.refetch()} />
            )}
          </div>
        ) : (
          <div
            ref={scroller}
            className="relative flex-1 overflow-y-auto overscroll-contain bg-muted/25 px-3 py-3 sm:px-4"
          >
            <div className="flex justify-center pb-2 text-muted-foreground text-xs">
              {hasNextPage ? (
                isFetchingNextPage ? (
                  <Loader2 className="size-4 animate-spin" aria-label="Cargando anteriores" />
                ) : (
                  <button
                    type="button"
                    className="rounded-full px-3 py-1 hover:bg-accent"
                    onClick={() => void fetchNextPage()}
                  >
                    Ver mensajes anteriores
                  </button>
                )
              ) : (
                <span>Inicio de la conversación con el copiloto</span>
              )}
            </div>
            <ol
              className="grid grid-cols-[minmax(0,1fr)] gap-2"
              aria-label="Mensajes con el copiloto"
            >
              {rows.map((r) =>
                'day' in r ? (
                  <li key={`d-${r.day}`} className="flex justify-center py-1.5">
                    <span className="rounded-full bg-card/90 px-3 py-0.5 font-medium text-muted-foreground text-xs shadow-xs">
                      {r.day}
                    </span>
                  </li>
                ) : (
                  <li key={`${r.entry.type}-${r.entry.id}`} className="flex min-w-0 flex-col">
                    {r.entry.type === 'proposal' ? (
                      <CopilotProposalCard p={r.entry} />
                    ) : r.entry.type === 'trace' ? (
                      <CopilotTraceRow e={r.entry} />
                    ) : r.entry.type === 'call' ? (
                      <CopilotCallCard c={r.entry} />
                    ) : (
                      <CopilotMessageRow m={r.entry} first={r.first} />
                    )}
                  </li>
                ),
              )}
            </ol>
          </div>
        )}

        <footer className="flex items-center justify-center gap-2 border-t bg-card/60 px-4 py-2.5 text-center text-muted-foreground text-xs">
          <Lock className="size-3.5 shrink-0" aria-hidden="true" />
          Solo lectura: al copiloto se le escribe desde WhatsApp.
        </footer>
      </section>
    </CopilotViewerProvider>
  )
}
