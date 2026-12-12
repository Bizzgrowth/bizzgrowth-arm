import type { InboxCounts, InboxLabel, WhatsappNumber } from '@inmobiliaria/contracts'
import { Search, SlidersHorizontal, UsersRound, X } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { EmployeeIaIcon } from '@/components/shared/employee-ia-icon'

import { useDebouncedValue } from '@/components/shared/use-debounced-value'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { CHANNEL_LABEL } from '@/features/channels/channel-icon'
import { cn } from '@/lib/utils'
import { INBOX_CHANNELS, type InboxFilter, type InboxSearch } from '../search'
import { ChipScroller } from './chip-scroller'
import { LabelDot } from './label-dot'

/*
 * Filtros de la bandeja: búsqueda, cápsulas con conteo (rueda horizontal, barra visible y
 * bordes que avisan que hay más; archivados, bloqueados y etiquetas al final) y "Más filtros"
 * (canal, línea de WhatsApp y cerradas). Todo vive en la URL. Al final, solo para
 * administradores, «Copiloto» (las conversaciones del equipo con el copiloto, en verde). «Grupos» (grupos de WhatsApp de la línea) después de «Sin leer», si la inmobiliaria los muestra.
 */

const CHIPS: { key: InboxFilter | 'all'; label: string; count: keyof InboxCounts }[] = [
  { key: 'all', label: 'Todas', count: 'all' },
  { key: 'unread', label: 'Sin leer', count: 'unread' },
  { key: 'mine', label: 'Mías', count: 'mine' },
  // El equipo escribió primero y la persona aún no responde (todavía no es lead).
  { key: 'contacts', label: 'Sin respuesta', count: 'contacts' },
  { key: 'escalated', label: 'Escaladas', count: 'escalated' },
  { key: 'paused', label: 'En pausa', count: 'paused' },
  // Archivados por mí y contactos bloqueados.
  { key: 'archived', label: 'Archivados', count: 'archived' },
  { key: 'blocked', label: 'Bloqueados', count: 'blocked' },
  // Spam que el Empleado IA dejó de atender (fuera de «Todas»).
  { key: 'spam', label: 'Spam', count: 'spam' },
]

const chipClass = (on: boolean) =>
  cn(
    'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 font-medium text-[0.8125rem] outline-none transition-colors duration-150',
    'focus-visible:ring-2 focus-visible:ring-ring/50',
    on
      ? 'border-primary bg-primary text-primary-foreground'
      : 'border-border bg-card text-foreground/80 hover:bg-accent',
  )

const countLabel = (n: number) => (n >= 99 ? '99+' : String(n))

export function InboxFilters({
  search,
  counts,
  numbers,
  labels,
  onChange,
  showCopilot = false,
  groups = null,
}: {
  search: InboxSearch
  counts: InboxCounts | undefined
  numbers: WhatsappNumber[]
  labels: InboxLabel[]
  onChange: (patch: Partial<InboxSearch>) => void
  /** El chip «Copiloto» (solo administradores). */
  showCopilot?: boolean
  /** El chip «Grupos» con cuántos grupos tienen mensajes sin leer (null = no se muestran). */
  groups?: { unread: number } | null
}) {
  const [text, setText] = useState(search.q ?? '')
  const q = useDebouncedValue(text.trim())
  // biome-ignore lint/correctness/useExhaustiveDependencies: solo al cambiar el texto
  useEffect(() => {
    if ((search.q ?? '') !== q) onChange({ q: q || undefined })
  }, [q])
  const ids = useId()
  const extra = Number(!!search.channel) + Number(!!search.numberId) + Number(!!search.status)
  const active = search.f ?? 'all'
  const copilot = search.v === 'copilot'
  const inGroups = search.v === 'groups' && !!groups
  // Salir de la vista del copiloto (o de grupos) al elegir un filtro de clientes.
  const leaveCopilot = { v: undefined, cp: undefined, g: undefined } as const

  return (
    <div className="grid gap-2.5 px-3 pt-3 pb-2">
      <div className="flex items-center gap-2">
        <Input
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={
            copilot
              ? 'Buscar chat o persona'
              : inGroups
                ? 'Buscar grupo'
                : 'Buscar por nombre o teléfono'
          }
          aria-label={
            copilot
              ? 'Buscar chats del copiloto'
              : inGroups
                ? 'Buscar grupos'
                : 'Buscar conversaciones'
          }
          leading={<Search className="size-4" aria-hidden="true" />}
          className="h-9"
        />
        <Popover>
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              size="icon"
              className="relative size-9 shrink-0"
              aria-label={extra ? `Más filtros (${extra} activos)` : 'Más filtros'}
            >
              <SlidersHorizontal />
              {extra > 0 && (
                <span className="absolute -top-1 -right-1 flex size-4 items-center justify-center rounded-full bg-primary font-semibold text-[0.625rem] text-primary-foreground">
                  {extra}
                </span>
              )}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="grid w-72 gap-3">
            <p className="font-medium text-sm">Más filtros</p>
            <div className="grid gap-1.5">
              <label htmlFor={`${ids}-canal`} className="text-muted-foreground text-xs">
                Canal
              </label>
              <Select
                value={search.channel ?? 'all'}
                onValueChange={(v) =>
                  onChange({
                    channel: v === 'all' ? undefined : (v as InboxSearch['channel']),
                    numberId: v === 'whatsapp' || v === 'all' ? search.numberId : undefined,
                  })
                }
              >
                <SelectTrigger size="sm" id={`${ids}-canal`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos los canales</SelectItem>
                  {INBOX_CHANNELS.map((c) => (
                    <SelectItem key={c} value={c}>
                      {CHANNEL_LABEL[c]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {numbers.length > 1 && (
              <div className="grid gap-1.5">
                <label htmlFor={`${ids}-numero`} className="text-muted-foreground text-xs">
                  Número de WhatsApp
                </label>
                <Select
                  value={search.numberId ?? 'all'}
                  onValueChange={(v) =>
                    onChange({
                      numberId: v === 'all' ? undefined : v,
                      channel: v === 'all' ? search.channel : 'whatsapp',
                    })
                  }
                >
                  <SelectTrigger size="sm" id={`${ids}-numero`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todos los números</SelectItem>
                    {numbers.map((n) => (
                      <SelectItem key={n.id} value={n.id}>
                        {n.name}
                        {n.phoneE164 ? ` · ${n.phoneE164}` : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="flex items-center justify-between gap-3 text-sm">
              <label htmlFor={`${ids}-estado`}>Estado</label>
              <Select
                value={search.status ?? 'all'}
                onValueChange={(v) =>
                  onChange({ status: v === 'all' ? undefined : (v as InboxSearch['status']) })
                }
              >
                <SelectTrigger size="sm" id={`${ids}-estado`} className="w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todas</SelectItem>
                  <SelectItem value="open">En curso</SelectItem>
                  <SelectItem value="closed">Cerradas</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {extra > 0 && (
              <Button
                variant="ghost"
                size="sm"
                className="justify-self-start"
                onClick={() =>
                  onChange({ channel: undefined, numberId: undefined, status: undefined })
                }
              >
                <X /> Quitar filtros
              </Button>
            )}
          </PopoverContent>
        </Popover>
      </div>
      <ChipScroller
        label="Filtrar conversaciones"
        className="-mx-3 px-3"
        reveal={`${active}|${search.label ?? ''}|${search.v ?? ''}|${groups ? 1 : 0}|${labels.length}|${counts ? JSON.stringify(counts) : ''}`}
      >
        {CHIPS.map((chip) => {
          const on = active === chip.key && !search.label && !copilot && !inGroups
          const n = counts?.[chip.count]
          const chipButton = (
            <button
              key={chip.key}
              type="button"
              aria-pressed={on}
              onClick={() =>
                onChange({
                  f: chip.key === 'all' ? undefined : chip.key,
                  label: undefined,
                  ...leaveCopilot,
                })
              }
              className={chipClass(on)}
            >
              {chip.label}
              {n !== undefined && n > 0 && (
                <span
                  className={cn(
                    'min-w-5 rounded-full px-1.5 text-center text-[0.6875rem] tabular-nums leading-5',
                    on ? 'bg-primary-foreground/20' : 'bg-muted text-muted-foreground',
                  )}
                >
                  {countLabel(n)}
                </span>
              )}
            </button>
          )
          if (chip.key !== 'unread' || !groups) return chipButton
          return [
            chipButton,
            <button
              key="groups"
              type="button"
              aria-pressed={inGroups}
              onClick={() =>
                onChange(
                  inGroups
                    ? leaveCopilot
                    : { v: 'groups', cp: undefined, f: undefined, label: undefined, c: undefined },
                )
              }
              className={chipClass(inGroups)}
            >
              <UsersRound className="size-3.5" aria-hidden="true" />
              Grupos
              {groups.unread > 0 && (
                <span
                  className={cn(
                    'min-w-5 rounded-full px-1.5 text-center text-[0.6875rem] tabular-nums leading-5',
                    inGroups ? 'bg-primary-foreground/20' : 'bg-muted text-muted-foreground',
                  )}
                >
                  {countLabel(groups.unread)}
                </span>
              )}
            </button>,
          ]
        })}
        {labels.map((l) => {
          const on = search.label === l.id && !copilot && !inGroups
          return (
            <button
              key={l.id}
              type="button"
              aria-pressed={on}
              onClick={() =>
                onChange({ label: on ? undefined : l.id, f: undefined, ...leaveCopilot })
              }
              className={chipClass(on)}
            >
              <LabelDot color={l.color} />
              {l.name}
            </button>
          )
        })}
        {showCopilot && (
          <button
            type="button"
            aria-pressed={copilot}
            onClick={() =>
              onChange(
                copilot
                  ? leaveCopilot
                  : { v: 'copilot', f: undefined, label: undefined, c: undefined, g: undefined },
              )
            }
            className={cn(
              chipClass(false),
              copilot
                ? 'border-gold bg-gold text-gold-foreground hover:bg-gold'
                : 'border-gold/50 text-gold-foreground hover:bg-gold/12 dark:text-gold',
            )}
          >
            <EmployeeIaIcon className="size-3.5" aria-hidden="true" />
            Copiloto
          </button>
        )}
      </ChipScroller>
    </div>
  )
}
