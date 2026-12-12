import {
  firstLinkOf,
  type Message,
  type MessageReaction,
  messageSchema,
} from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { BellRing, Check, CheckCheck, Clock3, Forward, Star, TriangleAlert } from 'lucide-react'
import { api } from '@/lib/api-client'
import { cn } from '@/lib/utils'
import { useThreadActions } from './context'
import { EditedBadge } from './trace-parts'

/*
 * Piezas comunes de la burbuja: cita, estado de entrega (⏱ pendiente, ✓ enviado, ✓✓
 * gris entregado, ✓✓ azul leído, ⚠ no entregado), reacciones y vista previa de enlaces (la
 * obtiene el SERVIDOR una vez).
 */

export function Quote({ msg, mine }: { msg: Message; mine: boolean }) {
  const q = msg.quoted
  if (!q) return null
  const jump = () => {
    if (!q.id) return
    const el = document.querySelector(`[data-message-id="${q.id}"]`)
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    el?.animate?.([{ opacity: 0.4 }, { opacity: 1 }], { duration: 700 })
  }
  return (
    <button
      type="button"
      onClick={jump}
      className={cn(
        'mb-1 block w-full rounded-lg border-l-4 px-2.5 py-1.5 text-left text-xs',
        mine
          ? 'border-primary-foreground/70 bg-primary-foreground/12'
          : 'border-primary bg-muted/70',
      )}
    >
      <span
        className={cn('block font-semibold', mine ? 'text-primary-foreground' : 'text-primary')}
      >
        {/* En un grupo, el nombre de quien escribió el citado. */}
        {q.authorName ??
          (q.fromCustomer === false ? 'Equipo' : q.fromCustomer ? 'Cliente' : 'Mensaje citado')}
      </span>
      <span className="line-clamp-2 opacity-85">{q.preview || 'Mensaje'}</span>
    </button>
  )
}

export function DeliveryTicks({
  status,
  mine,
}: {
  status: Message['deliveryStatus']
  mine: boolean
}) {
  if (!status) return null
  const base = cn('size-3.5', mine ? 'text-primary-foreground/80' : 'text-muted-foreground')
  if (status === 'pending') return <Clock3 className={base} aria-label="Enviando" />
  if (status === 'failed')
    return <TriangleAlert className="size-3.5 text-destructive" aria-label="No entregado" />
  if (status === 'sent') return <Check className={base} aria-label="Enviado" />
  if (status === 'delivered') return <CheckCheck className={base} aria-label="Entregado" />
  return <CheckCheck className="size-3.5 text-info" aria-label="Leído" />
}

export function Reactions({ list, mine }: { list: MessageReaction[] | undefined; mine: boolean }) {
  if (!list?.length) return null
  const counts = new Map<string, number>()
  for (const r of list) counts.set(r.emoji, (counts.get(r.emoji) ?? 0) + 1)
  const label = list
    .map((r) => `${r.emoji} ${r.by === 'customer' ? 'del cliente' : 'del equipo'}`)
    .join(', ')
  return (
    <div
      className={cn('-mt-1.5 flex', mine ? 'justify-end pr-2' : 'justify-start pl-2')}
      role="img"
      aria-label={`Reacciones: ${label}`}
      title={label}
    >
      <span className="flex items-center gap-0.5 rounded-full border bg-card px-1.5 py-0.5 text-sm shadow-xs">
        {[...counts].map(([e, n]) => (
          <span key={e}>
            {e}
            {n > 1 && <span className="ml-0.5 text-muted-foreground text-xs">{n}</span>}
          </span>
        ))}
      </span>
    </div>
  )
}

export function MetaRow({ msg, mine, time }: { msg: Message; mine: boolean; time: string }) {
  return (
    <span
      className={cn(
        'mt-0.5 flex items-center justify-end gap-1 text-[0.6875rem] tabular-nums',
        mine ? 'text-primary-foreground/80' : 'text-muted-foreground',
      )}
    >
      {msg.starred && <Star className="size-3 fill-current" aria-label="Destacado" />}
      {/* «Editado» con el historial (al pasar el mouse o con un toque). */}
      {msg.editedAt && <EditedBadge msg={msg} />}
      <span>{time}</span>
      {mine && <DeliveryTicks status={msg.deliveryStatus} mine={mine} />}
    </span>
  )
}

export function ForwardedTag({ mine }: { mine: boolean }) {
  return (
    <span
      className={cn(
        'mb-0.5 flex items-center gap-1 text-[0.6875rem] italic',
        mine ? 'text-primary-foreground/75' : 'text-muted-foreground',
      )}
    >
      <Forward className="size-3" aria-hidden="true" /> Reenviado
    </span>
  )
}

/** Marca discreta de un aviso automático (confirmación, recordatorio…) enviado al cliente. */
export function AutomaticTag({ mine }: { mine: boolean }) {
  return (
    <span
      className={cn(
        'mb-0.5 flex items-center gap-1 text-[0.6875rem] italic',
        mine ? 'text-primary-foreground/75' : 'text-muted-foreground',
      )}
    >
      <BellRing className="size-3" aria-hidden="true" /> Aviso automático
    </span>
  )
}

/** Vista previa del primer enlace (título, sitio e imagen privada). Se pide una sola vez. */
export function LinkPreviewCard({ msg, mine }: { msg: Message; mine: boolean }) {
  const ctx = useThreadActions()
  const link = msg.deletedAt ? null : firstLinkOf(msg.content)
  const q = useQuery({
    queryKey: ['inbox', 'link-preview', msg.id],
    queryFn: ({ signal }) =>
      api.get(`/v1/conversations/${msg.conversationId}/messages/${msg.id}/link-preview`, {
        schema: messageSchema,
        signal,
      }),
    // Una sola vez por mensaje (si el sitio no respondió, la API ya no lo reintenta).
    enabled: !!ctx && !!link && !msg.linkPreview && !msg.id.startsWith('pending-'),
    staleTime: Number.POSITIVE_INFINITY,
    meta: { silentError: true },
  })
  const p = msg.linkPreview ?? q.data?.linkPreview
  if (!link || !p || (!p.title && !p.description)) return null
  return (
    <a
      href={p.url}
      target="_blank"
      rel="noopener noreferrer nofollow"
      className={cn(
        'mb-1 flex overflow-hidden rounded-lg text-left',
        mine ? 'bg-primary-foreground/12' : 'bg-muted/70',
      )}
    >
      {p.imageUrl && (
        <img src={p.imageUrl} alt="" loading="lazy" className="w-20 shrink-0 object-cover" />
      )}
      <span className="grid min-w-0 gap-0.5 p-2">
        {p.siteName && (
          <span className="truncate text-[0.6875rem] uppercase tracking-wide opacity-70">
            {p.siteName}
          </span>
        )}
        {p.title && <span className="line-clamp-2 font-medium text-sm">{p.title}</span>}
        {p.description && <span className="line-clamp-2 text-xs opacity-80">{p.description}</span>}
      </span>
    </a>
  )
}
