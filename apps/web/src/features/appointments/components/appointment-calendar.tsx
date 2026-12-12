import type { AppointmentItem } from '@inmobiliaria/contracts'
import { Link } from '@tanstack/react-router'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { AnimatePresence, m, type Variants } from 'motion/react'
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react'
import { SegmentedControl } from '@/components/shared/segmented-control'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { formatTime } from '@/features/properties/format'
import { cn } from '@/lib/utils'
import { ease } from '@/motion/presets'
import {
  addDays,
  addMonths,
  formatLongDay,
  formatShortDay,
  monthGridDays,
  periodTitle,
  sameMonth,
  timeToMinutes,
  todayYmd,
  weekDays,
  zonedParts,
} from '../datetime'
import { STATUS_DOT, STATUS_LABELS } from '../status'

export type CalendarMode = 'month' | 'week'

const WEEKDAY_HEADERS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom']
const DAY_START = 7
const DAY_END = 20
const HOUR_PX = 56

const slide: Variants = {
  enter: (dir: number) => ({ opacity: 0, x: dir * 48 }),
  center: { opacity: 1, x: 0, transition: { duration: 0.32, ease: ease.outExpo } },
  exit: (dir: number) => ({ opacity: 0, x: dir * -48, transition: { duration: 0.16 } }),
}

function byDay(items: AppointmentItem[]) {
  const map = new Map<string, AppointmentItem[]>()
  for (const a of [...items].sort((x, y) => x.scheduledAt.localeCompare(y.scheduledAt))) {
    const day = zonedParts(a.scheduledAt).date
    map.set(day, [...(map.get(day) ?? []), a])
  }
  return map
}

const leadLabel = (a: AppointmentItem) => a.lead.name ?? a.lead.phone

/**
 * Calendario ligero (mes y semana) sin librerías: cuadrícula de 6 semanas o columnas por día
 * con las citas posicionadas por hora. Navegación con flechas entre días, transición
 * deslizante según la dirección (con movimiento reducido solo se desvanece).
 */
export function AppointmentCalendar({
  mode,
  date,
  items,
  loading,
  onNavigate,
}: {
  mode: CalendarMode
  date: string
  items: AppointmentItem[]
  loading: boolean
  onNavigate: (next: { date?: string; mode?: CalendarMode }) => void
}) {
  const [dir, setDir] = useState(0)
  const grouped = useMemo(() => byDay(items), [items])
  const today = todayYmd()

  const go = (step: number) => {
    setDir(step)
    onNavigate({ date: mode === 'month' ? addMonths(date, step) : addDays(date, step * 7) })
  }

  const periodKey = mode === 'month' ? `m-${date.slice(0, 7)}` : `w-${weekDays(date)[0]}`

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="icon-sm"
            onClick={() => go(-1)}
            aria-label="Periodo anterior"
          >
            <ChevronLeft />
          </Button>
          <Button
            variant="outline"
            size="icon-sm"
            onClick={() => go(1)}
            aria-label="Periodo siguiente"
          >
            <ChevronRight />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setDir(today < date ? -1 : 1)
              onNavigate({ date: today })
            }}
          >
            Hoy
          </Button>
          <h2 className="ml-2 font-display font-semibold text-lg" aria-live="polite">
            {periodTitle(mode, date)}
          </h2>
        </div>
        <SegmentedControl
          size="sm"
          label="Vista del calendario"
          value={mode}
          onChange={(v) => {
            setDir(0)
            onNavigate({ mode: v })
          }}
          options={[
            { value: 'month', label: 'Mes' },
            { value: 'week', label: 'Semana' },
          ]}
        />
      </div>

      <div className="relative overflow-hidden rounded-2xl border bg-card shadow-sm">
        <AnimatePresence mode="popLayout" initial={false} custom={dir}>
          <m.div
            key={periodKey}
            custom={dir}
            variants={slide}
            initial="enter"
            animate="center"
            exit="exit"
            aria-busy={loading}
          >
            {mode === 'month' ? (
              <MonthGrid
                date={date}
                today={today}
                grouped={grouped}
                loading={loading}
                onOpenDay={(day) => {
                  setDir(0)
                  onNavigate({ date: day, mode: 'week' })
                }}
              />
            ) : (
              <WeekGrid date={date} today={today} grouped={grouped} loading={loading} />
            )}
          </m.div>
        </AnimatePresence>
      </div>
    </div>
  )
}

/** Navegación con flechas entre los días (roving tabindex). */
function useDayKeys(days: string[], initial: string) {
  const [focused, setFocused] = useState(days.includes(initial) ? initial : (days[0] ?? initial))
  const refs = useRef(new Map<string, HTMLButtonElement>())
  const shouldFocus = useRef(false)

  useEffect(() => {
    setFocused(days.includes(initial) ? initial : (days[0] ?? initial))
  }, [days, initial])

  useEffect(() => {
    if (shouldFocus.current) {
      refs.current.get(focused)?.focus()
      shouldFocus.current = false
    }
  }, [focused])

  const onKeyDown = (e: KeyboardEvent, cols: number) => {
    const deltas: Record<string, number> = {
      ArrowRight: 1,
      ArrowLeft: -1,
      ArrowDown: cols,
      ArrowUp: -cols,
      Home: -(days.indexOf(focused) % cols),
      End: cols - 1 - (days.indexOf(focused) % cols),
    }
    const delta = deltas[e.key]
    if (delta === undefined) return
    const next = days[days.indexOf(focused) + delta]
    if (!next) return
    e.preventDefault()
    shouldFocus.current = true
    setFocused(next)
  }

  const register = (day: string) => (el: HTMLButtonElement | null) => {
    if (el) refs.current.set(day, el)
    else refs.current.delete(day)
  }

  return { focused, onKeyDown, register }
}

function MonthGrid({
  date,
  today,
  grouped,
  loading,
  onOpenDay,
}: {
  date: string
  today: string
  grouped: Map<string, AppointmentItem[]>
  loading: boolean
  onOpenDay: (day: string) => void
}) {
  const days = useMemo(() => monthGridDays(date), [date])
  const { focused, onKeyDown, register } = useDayKeys(days, date)
  const weeks = Array.from({ length: 6 }, (_, w) => days.slice(w * 7, w * 7 + 7))

  return (
    <section aria-label="Calendario mensual de citas">
      <div aria-hidden="true" className="grid grid-cols-7 border-b bg-muted/40">
        {WEEKDAY_HEADERS.map((d) => (
          <div
            key={d}
            className="py-2 text-center font-medium text-muted-foreground text-xs uppercase tracking-wide"
          >
            {d}
          </div>
        ))}
      </div>
      {weeks.map((week) => (
        <div key={week[0]} className="grid grid-cols-7 border-b last:border-b-0">
          {week.map((day) => {
            const list = grouped.get(day) ?? []
            const outside = !sameMonth(day, date)
            const isToday = day === today
            return (
              <div
                key={day}
                className={cn(
                  'flex min-h-20 flex-col gap-1 border-r p-1 last:border-r-0 sm:min-h-28 sm:p-1.5',
                  outside && 'bg-muted/30',
                )}
              >
                <button
                  ref={register(day)}
                  type="button"
                  tabIndex={day === focused ? 0 : -1}
                  onKeyDown={(e) => onKeyDown(e, 7)}
                  onClick={() => onOpenDay(day)}
                  aria-label={`${formatLongDay(day)}: ${list.length === 0 ? 'sin citas' : `${list.length} citas`}. Abrir semana`}
                  className={cn(
                    'flex size-7 items-center justify-center self-end rounded-full text-xs tabular-nums transition-colors sm:self-start',
                    'hover:bg-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40',
                    outside && 'text-muted-foreground/70',
                    isToday &&
                      'bg-primary font-semibold text-primary-foreground hover:bg-primary/90',
                  )}
                >
                  {Number(day.slice(8))}
                </button>
                {loading ? (
                  day.endsWith('3') || day.endsWith('7') ? (
                    <Skeleton className="h-4 w-full rounded" />
                  ) : null
                ) : (
                  <>
                    {/* Móvil: puntos; escritorio: hasta 3 fichas + "+N más". */}
                    <div className="flex flex-wrap gap-0.5 px-0.5 sm:hidden" aria-hidden="true">
                      {list.slice(0, 4).map((a) => (
                        <span
                          key={a.id}
                          className={cn('size-1.5 rounded-full', STATUS_DOT[a.status])}
                        />
                      ))}
                    </div>
                    <div className="hidden gap-0.5 sm:grid">
                      {list.slice(0, 3).map((a) => (
                        <EventChip key={a.id} appointment={a} />
                      ))}
                      {list.length > 3 && (
                        <button
                          type="button"
                          tabIndex={-1}
                          onClick={() => onOpenDay(day)}
                          className="rounded px-1.5 text-left font-medium text-muted-foreground text-xs hover:text-foreground"
                        >
                          +{list.length - 3} más
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
            )
          })}
        </div>
      ))}
    </section>
  )
}

function EventChip({ appointment: a }: { appointment: AppointmentItem }) {
  return (
    <Link
      to="/appointments/$id"
      params={{ id: a.id }}
      tabIndex={-1}
      title={`${formatTime(a.scheduledAt)} · ${leadLabel(a)} · ${STATUS_LABELS[a.status]}`}
      className={cn(
        'flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs transition-colors hover:bg-accent',
        (a.status === 'cancelled' || a.status === 'no_show') && 'line-through opacity-60',
      )}
    >
      <span
        className={cn('size-1.5 shrink-0 rounded-full', STATUS_DOT[a.status])}
        aria-hidden="true"
      />
      <span className="shrink-0 text-muted-foreground tabular-nums">
        {formatTime(a.scheduledAt)}
      </span>
      <span className="truncate font-medium">{leadLabel(a)}</span>
    </Link>
  )
}

/** Carriles para citas que se cruzan en un mismo día. */
function layoutDay(list: AppointmentItem[]) {
  const placed: { a: AppointmentItem; start: number; end: number; lane: number; lanes: number }[] =
    []
  let cluster: typeof placed = []
  let clusterEnd = -1
  const flush = () => {
    const lanes = Math.max(1, ...cluster.map((p) => p.lane + 1))
    for (const p of cluster) p.lanes = lanes
    cluster = []
  }
  for (const a of list) {
    const start = timeToMinutes(zonedParts(a.scheduledAt).time)
    const end = start + a.durationMinutes
    if (start >= clusterEnd) flush()
    const used = new Set(cluster.filter((p) => p.end > start).map((p) => p.lane))
    let lane = 0
    while (used.has(lane)) lane += 1
    const item = { a, start, end, lane, lanes: 1 }
    cluster.push(item)
    placed.push(item)
    clusterEnd = Math.max(clusterEnd, end)
  }
  flush()
  return placed
}

function WeekGrid({
  date,
  today,
  grouped,
  loading,
}: {
  date: string
  today: string
  grouped: Map<string, AppointmentItem[]>
  loading: boolean
}) {
  const days = useMemo(() => weekDays(date), [date])
  const { focused, onKeyDown, register } = useDayKeys(days, date)
  const hours = Array.from({ length: DAY_END - DAY_START }, (_, i) => DAY_START + i)
  const nowMin = timeToMinutes(zonedParts(new Date().toISOString()).time)
  const height = hours.length * HOUR_PX

  return (
    <div className="overflow-x-auto">
      <section aria-label="Calendario semanal de citas" className="min-w-[44rem]">
        <div className="grid grid-cols-[3.5rem_repeat(7,1fr)] border-b bg-muted/40">
          <div />
          {days.map((day) => (
            <div key={day} className="py-1.5 text-center">
              <button
                ref={register(day)}
                type="button"
                tabIndex={day === focused ? 0 : -1}
                onKeyDown={(e) => onKeyDown(e, 1)}
                aria-label={`${formatLongDay(day)}: ${(grouped.get(day) ?? []).length} citas`}
                className={cn(
                  'rounded-lg px-2 py-1 text-xs capitalize transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40',
                  day === today &&
                    'bg-primary font-semibold text-primary-foreground hover:bg-primary/90',
                )}
              >
                {formatShortDay(day)}
              </button>
            </div>
          ))}
        </div>
        <div className="relative grid grid-cols-[3.5rem_repeat(7,1fr)]" style={{ height }}>
          <div aria-hidden="true" className="relative border-r">
            {hours.map((h) => (
              <span
                key={h}
                className="absolute right-2 -translate-y-1/2 text-[0.6875rem] text-muted-foreground tabular-nums first:translate-y-0"
                style={{ top: (h - DAY_START) * HOUR_PX }}
              >
                {h}:00
              </span>
            ))}
          </div>
          {days.map((day) => (
            <div
              key={day}
              className={cn(
                'relative border-r last:border-r-0',
                day === today && 'bg-primary/[0.03]',
              )}
            >
              {hours.map((h) => (
                <div
                  key={h}
                  aria-hidden="true"
                  className="absolute inset-x-0 border-t border-dashed first:border-t-0"
                  style={{ top: (h - DAY_START) * HOUR_PX }}
                />
              ))}
              {day === today && nowMin >= DAY_START * 60 && nowMin <= DAY_END * 60 && (
                <div
                  aria-hidden="true"
                  className="absolute inset-x-0 z-10 h-0.5 bg-destructive/70"
                  style={{ top: ((nowMin - DAY_START * 60) / 60) * HOUR_PX }}
                />
              )}
              {loading && day === days[2] && (
                <Skeleton className="absolute inset-x-1 h-20" style={{ top: 2 * HOUR_PX }} />
              )}
              {!loading &&
                layoutDay(grouped.get(day) ?? []).map(({ a, start, end, lane, lanes }, i) => {
                  const top = Math.max(0, ((start - DAY_START * 60) / 60) * HOUR_PX)
                  const bottom = Math.min(height, ((end - DAY_START * 60) / 60) * HOUR_PX)
                  return (
                    <m.div
                      key={a.id}
                      initial={{ opacity: 0, scale: 0.96 }}
                      animate={{ opacity: 1, scale: 1 }}
                      transition={{ duration: 0.25, ease: ease.outExpo, delay: i * 0.03 }}
                      className="absolute p-0.5"
                      style={{
                        top,
                        height: Math.max(26, bottom - top),
                        left: `${(lane / lanes) * 100}%`,
                        width: `${100 / lanes}%`,
                      }}
                    >
                      <Link
                        to="/appointments/$id"
                        params={{ id: a.id }}
                        className={cn(
                          'flex h-full flex-col overflow-hidden rounded-lg border-l-[3px] bg-accent/80 px-1.5 py-1 text-xs shadow-xs',
                          'transition-[translate,box-shadow] duration-200 hover:-translate-y-px hover:shadow-md focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40',
                          STATUS_BORDER[a.status],
                          (a.status === 'cancelled' || a.status === 'no_show') && 'opacity-60',
                        )}
                        aria-label={`${formatTime(a.scheduledAt)}, ${leadLabel(a)}, ${STATUS_LABELS[a.status]}`}
                      >
                        <span className="font-semibold tabular-nums">
                          {formatTime(a.scheduledAt)}
                        </span>
                        <span className="truncate font-medium">{leadLabel(a)}</span>
                        {a.property && (
                          <span className="truncate text-muted-foreground">{a.property.title}</span>
                        )}
                      </Link>
                    </m.div>
                  )
                })}
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}

const STATUS_BORDER: Record<AppointmentItem['status'], string> = {
  scheduled: 'border-primary',
  confirmed: 'border-success',
  completed: 'border-muted-foreground',
  cancelled: 'border-destructive',
  no_show: 'border-warning',
  pending_approval: 'border-gold',
  escalated: 'border-destructive',
}
