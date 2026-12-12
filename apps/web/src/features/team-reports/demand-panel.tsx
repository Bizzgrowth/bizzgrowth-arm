import type { DemandGroup } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { SearchCheck, SearchX } from 'lucide-react'
import { m } from 'motion/react'
import { useState } from 'react'
import { formatInteger } from '@/components/shared/formatters'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Panel, PanelEmpty, RowsSkeleton } from '@/features/dashboard/components/panel'
import { ease } from '@/motion/presets'
import { type DemandDays, demandQuery } from './api'

/*
 * «Lo que piden y no hay» en el tablero: las búsquedas del Empleado IA que no encontraron
 * nada (o casi nada), agrupadas por lo que pedían. Sirve para captar inventario: si 9 clientes
 * pidieron 3 habitaciones en Chía por menos de 350 M, ahí hay negocio. Sin datos personales.
 */

const PERIODS: { value: DemandDays; label: string }[] = [
  { value: 7, label: 'Últimos 7 días' },
  { value: 30, label: 'Últimos 30 días' },
  { value: 90, label: 'Últimos 90 días' },
]

const MAX_ROWS = 8
const dayFmt = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short' })
const plural = (n: number, one: string, many: string) =>
  `${formatInteger(n)} ${n === 1 ? one : many}`

function DemandRow({ g, max, index }: { g: DemandGroup; max: number; index: number }) {
  const width = Math.max(6, Math.round((g.clients / max) * 100))
  return (
    <li className="grid gap-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <p className="min-w-0 text-pretty font-medium text-sm first-letter:uppercase">{g.label}</p>
        <span className="shrink-0 font-display font-semibold text-base tabular-nums">
          {formatInteger(g.clients)}
          <span className="ml-1 font-normal font-sans text-muted-foreground text-xs">
            {g.clients === 1 ? 'cliente' : 'clientes'}
          </span>
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <m.div
          className="h-full rounded-full bg-primary"
          initial={{ width: 0 }}
          animate={{ width: `${width}%` }}
          transition={{ duration: 0.6, ease: ease.outExpo, delay: 0.05 * index }}
        />
      </div>
      <p className="text-muted-foreground text-xs">
        {plural(g.searches, 'búsqueda', 'búsquedas')}
        {g.noResults > 0 && ` · ${plural(g.noResults, 'sin resultados', 'sin resultados')}`}
        {` · última el ${dayFmt.format(new Date(g.lastAt))}`}
      </p>
    </li>
  )
}

export function DemandPanel() {
  const [days, setDays] = useState<DemandDays>(30)
  const q = useQuery(demandQuery(days))
  const r = q.data
  const groups = r?.groups.slice(0, MAX_ROWS) ?? []
  const max = Math.max(1, ...groups.map((g) => g.clients))

  return (
    <Panel
      title="Lo que piden y no hay"
      description={
        r
          ? `Búsquedas del Empleado IA con ${r.fewResultsMax === 0 ? 'ningún resultado' : `${r.fewResultsMax} resultados o menos`}, agrupadas por lo que pedían`
          : 'Demanda que tu inventario no cubre'
      }
      action={
        <Select value={String(days)} onValueChange={(v) => setDays(Number(v) as DemandDays)}>
          <SelectTrigger className="h-8 w-40 text-xs" aria-label="Período de la demanda">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            {PERIODS.map((p) => (
              <SelectItem key={p.value} value={String(p.value)}>
                {p.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      }
      className="min-h-48"
      stackAction
    >
      {q.isError && !r ? (
        <PanelEmpty icon={<SearchX />} text="No se pudo cargar la demanda." />
      ) : !r ? (
        <RowsSkeleton rows={3} />
      ) : groups.length === 0 ? (
        <PanelEmpty
          icon={<SearchCheck />}
          text="En este período el Empleado IA encontró lo que pidieron tus clientes."
        />
      ) : (
        <ul className="grid gap-4">
          {groups.map((g, i) => (
            <DemandRow key={g.key} g={g} max={max} index={i} />
          ))}
        </ul>
      )}
    </Panel>
  )
}
