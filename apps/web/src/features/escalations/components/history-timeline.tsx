import type { EscalationHistoryEntry } from '@inmobiliaria/contracts'
import {
  ArrowUpCircle,
  CheckCircle2,
  CircleDot,
  Copy,
  Lock,
  type LucideIcon,
  MessageSquareText,
  Paperclip,
  Pencil,
  RotateCcw,
  UserCheck,
} from 'lucide-react'
import { m } from 'motion/react'
import { EmployeeIaIcon } from '@/components/shared/employee-ia-icon'
import { formatDateTime, formatRelative } from '@/components/shared/formatters'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import {
  ESCALATION_HISTORY_ACTION_LABELS,
  ESCALATION_PRIORITY_LABELS,
  ESCALATION_STATUS_LABELS,
  label,
} from '@/lib/labels'
import { cn, initials } from '@/lib/utils'
import { staggerContainer, staggerItem } from '@/motion/presets'

const DEFAULT_META = { icon: CircleDot, tone: 'bg-muted text-muted-foreground' }

/** Icono y tono por acción; el texto sale de `ESCALATION_HISTORY_ACTION_LABELS`. */
const ACTION_META: Record<EscalationHistoryEntry['action'], { icon: LucideIcon; tone: string }> = {
  created: { icon: CircleDot, tone: 'bg-primary/12 text-primary' },
  updated: { icon: Pencil, tone: 'bg-muted text-muted-foreground' },
  assigned: { icon: UserCheck, tone: 'bg-info/12 text-info' },
  resolved: { icon: CheckCircle2, tone: 'bg-success/12 text-success' },
  closed: { icon: Lock, tone: 'bg-muted text-muted-foreground' },
  reopened: { icon: RotateCcw, tone: 'bg-warning/18 text-warning-foreground' },
  note: { icon: MessageSquareText, tone: 'bg-secondary text-secondary-foreground' },
  priority_raised: { icon: ArrowUpCircle, tone: 'bg-destructive/10 text-destructive' },
  deduplicated: { icon: Copy, tone: 'bg-muted text-muted-foreground' },
  attachment_added: { icon: Paperclip, tone: 'bg-muted text-muted-foreground' },
  attachment_removed: { icon: Paperclip, tone: 'bg-muted text-muted-foreground' },
}

function changeText(entry: EscalationHistoryEntry): string | null {
  if (entry.from_status && entry.to_status && entry.from_status !== entry.to_status) {
    return `${label(ESCALATION_STATUS_LABELS, entry.from_status)} → ${label(ESCALATION_STATUS_LABELS, entry.to_status)}`
  }
  const priority = entry.changes?.priority
  if (typeof priority === 'string' && priority) {
    return `Prioridad: ${label(ESCALATION_PRIORITY_LABELS, priority)}`
  }
  return null
}

/** Línea de tiempo del historial (más reciente arriba), con entrada escalonada. */
export function HistoryTimeline({ history }: { history: EscalationHistoryEntry[] }) {
  const entries = [...history].sort((a, b) => b.at.localeCompare(a.at))
  if (entries.length === 0) {
    return <p className="text-muted-foreground text-sm">Sin movimientos registrados.</p>
  }
  return (
    <m.ol
      variants={staggerContainer(0.05)}
      initial="hidden"
      animate="visible"
      className="relative grid gap-5 before:absolute before:top-2 before:bottom-2 before:left-4 before:w-px before:bg-border"
    >
      {entries.map((entry, i) => {
        const meta = ACTION_META[entry.action] ?? DEFAULT_META
        const Icon = entry.by === null && entry.action === 'created' ? EmployeeIaIcon : meta.icon
        const change = changeText(entry)
        return (
          <m.li
            // biome-ignore lint/suspicious/noArrayIndexKey: el historial no tiene id; fecha+índice es estable
            key={`${entry.at}-${i}`}
            variants={staggerItem}
            className="relative flex gap-3"
          >
            <span
              className={cn(
                'relative z-10 flex size-8 shrink-0 items-center justify-center rounded-full ring-4 ring-card',
                meta.tone,
              )}
            >
              {entry.by_avatar_url ? (
                <Avatar className="size-8">
                  <AvatarImage src={entry.by_avatar_url} alt="" />
                  <AvatarFallback className="text-[0.625rem]">
                    {initials(entry.by_name ?? '')}
                  </AvatarFallback>
                </Avatar>
              ) : (
                <Icon className="size-4" aria-hidden="true" />
              )}
            </span>
            <div className="grid min-w-0 gap-0.5 pt-1">
              <p className="text-sm">
                <span className="font-medium">
                  {label(ESCALATION_HISTORY_ACTION_LABELS, entry.action)}
                </span>
                <span className="text-muted-foreground">
                  {' · '}
                  {entry.by_name ?? (entry.by ? 'Equipo' : 'Empleado IA')}
                </span>
              </p>
              {change && <p className="text-muted-foreground text-xs">{change}</p>}
              {entry.note && (
                <p className="mt-1 whitespace-pre-wrap rounded-lg bg-muted/60 px-3 py-2 text-sm">
                  {entry.note}
                </p>
              )}
              <time
                dateTime={entry.at}
                title={formatDateTime(entry.at)}
                className="text-muted-foreground text-xs"
              >
                {formatRelative(entry.at)}
              </time>
            </div>
          </m.li>
        )
      })}
    </m.ol>
  )
}
