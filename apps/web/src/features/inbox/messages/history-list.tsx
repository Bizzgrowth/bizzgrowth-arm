import type { Message, MessageRevision } from '@inmobiliaria/contracts'
import { formatDateTime } from '@/features/properties/format'
import { cn } from '@/lib/utils'

/*
 * Historial de un mensaje, visible para TODO el equipo: la versión original, cada edición
 * con su hora y autor, la versión actual y los eventos de eliminar, ocultar y restaurar. Las
 * revisiones guardan el texto ANTERIOR a cada cambio; aquí se convierten en versiones.
 */

export interface HistoryStep {
  key: string
  title: string
  who: string
  at: string
  text: string | null
  current?: boolean
  event?: boolean
}

/** Quién hizo un cambio, como lo diría WhatsApp («Cliente», «Desde el celular», «Ana»). */
export function actorOf(r: Pick<MessageRevision, 'by' | 'via' | 'userName'>): string {
  if (r.by === 'customer') return 'Cliente'
  if (r.via === 'phone') return 'Asesor desde el celular'
  return r.userName ?? 'Equipo (CRM)'
}

const EVENT_TITLE = {
  delete: 'Eliminado',
  hide: 'Oculto en el CRM',
  restore: 'Restaurado',
} as const

export function historySteps(msg: Message): HistoryStep[] {
  const revs = msg.revisions ?? []
  const edits = revs.filter((r) => r.action === 'edit')
  const author = msg.role === 'user' ? 'Cliente' : msg.humanViaProvider ? 'Asesor' : 'Equipo'
  const steps: HistoryStep[] = []
  if (edits.length) {
    steps.push({
      key: 'original',
      title: 'Original',
      who: author,
      at: msg.createdAt,
      text: edits[0]?.content ?? '',
    })
  }
  edits.forEach((r, i) => {
    const last = i === edits.length - 1
    steps.push({
      key: r.id,
      title: last ? 'Actual' : `Edición ${i + 1}`,
      who: actorOf(r),
      at: r.at,
      text: last
        ? msg.contentWithheld
          ? ''
          : (msg.media?.caption ?? msg.content)
        : (edits[i + 1]?.content ?? ''),
      current: last,
    })
  })
  for (const r of revs) {
    if (r.action === 'edit') continue
    steps.push({
      key: r.id,
      title: EVENT_TITLE[r.action],
      who: actorOf(r),
      at: r.at,
      text: null,
      event: true,
    })
  }
  return steps.sort((a, b) => a.at.localeCompare(b.at))
}

export function HistoryList({ msg, compact }: { msg: Message; compact?: boolean }) {
  const steps = historySteps(msg)
  if (steps.length === 0) {
    return <p className="text-muted-foreground text-sm">Sin cambios registrados.</p>
  }
  return (
    <ol
      className={cn(
        'grid gap-2',
        compact ? 'max-h-72 overflow-y-auto' : 'max-h-96 overflow-y-auto',
      )}
    >
      {steps.map((s) => (
        <li
          key={s.key}
          className={cn(
            'rounded-xl border p-2.5 text-sm',
            s.current ? 'border-primary/40 bg-primary/5' : 'bg-muted/40',
          )}
        >
          <p className="mb-0.5 flex flex-wrap items-center justify-between gap-x-2 text-muted-foreground text-xs">
            <span className="font-medium text-foreground">{s.title}</span>
            <span>
              {s.who} · {formatDateTime(s.at)}
            </span>
          </p>
          {s.text !== null &&
            (s.text ? (
              <p className="whitespace-pre-wrap break-words">{s.text}</p>
            ) : (
              <p className="text-muted-foreground italic">Contenido restringido</p>
            ))}
        </li>
      ))}
    </ol>
  )
}
