import {
  ASSISTANT_NODE_META,
  type AssistantDiffEntry,
  type AssistantNodeId,
} from '@inmobiliaria/contracts'
import { ArrowRight } from 'lucide-react'
import { FIELD_UNITS, optionLabel } from '../copy'
import { NODE_ICONS } from '../node-visuals'

/*
 * Diferencias entre dos configuraciones, legibles y agrupadas por paso: «Duración de la visita:
 * 60 → 45 min», «Motivos de escalación: + Financiación». Los valores llegan tal cual de la API
 * (`assistantDiff` de contracts); aquí solo se traducen.
 */

const clip = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** Valor de un campo en lenguaje simple. */
export function formatValue(field: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return 'vacío'
  if (typeof value === 'boolean') return value ? 'Sí' : 'No'
  if (typeof value === 'number')
    return `${value}${FIELD_UNITS[field] ? ` ${FIELD_UNITS[field]}` : ''}`
  if (typeof value === 'string') {
    const label = optionLabel(field, value)
    return label === value ? `«${clip(value)}»` : label
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return 'ninguno'
    if (field === 'questions') {
      return value
        .map(
          (q: { field: string; required: boolean }) =>
            `${optionLabel('field', q.field)}${q.required ? ' (obligatoria)' : ''}`,
        )
        .join(', ')
    }
    if (field === 'never_say') {
      return value
        .map(
          (r: { text: string; block_in_output: boolean }) =>
            `«${clip(r.text, 40)}»${r.block_in_output ? ' (bloqueada)' : ''}`,
        )
        .join(', ')
    }
    if (field === 'examples')
      return `${value.length} ${value.length === 1 ? 'ejemplo' : 'ejemplos'}`
    return value.map((v) => (typeof v === 'string' ? optionLabel(field, v) : String(v))).join(', ')
  }
  return clip(JSON.stringify(value))
}

/** «+ Financiación · − Queja» para listas de opciones; null si no aplica. */
function listChange(entry: AssistantDiffEntry): string | null {
  const { before, after, field } = entry
  if (!Array.isArray(before) || !Array.isArray(after)) return null
  if (![...before, ...after].every((v) => typeof v === 'string')) return null
  const added = (after as string[]).filter((v) => !(before as string[]).includes(v))
  const removed = (before as string[]).filter((v) => !(after as string[]).includes(v))
  if (added.length + removed.length === 0) return 'mismo contenido, otro orden'
  return [
    ...added.map((v) => `+ ${optionLabel(field, v)}`),
    ...removed.map((v) => `− ${optionLabel(field, v)}`),
  ].join(' · ')
}

export function DiffList({ diff, empty }: { diff: AssistantDiffEntry[]; empty: string }) {
  if (diff.length === 0) {
    return <p className="rounded-xl bg-muted/50 px-3 py-3 text-muted-foreground text-sm">{empty}</p>
  }
  const nodes = [...new Set(diff.map((d) => d.node))] as AssistantNodeId[]
  return (
    <ul className="grid gap-3" aria-label="Cambios">
      {nodes.map((node) => {
        const Icon = NODE_ICONS[node]
        return (
          <li key={node} className="grid gap-2 rounded-xl border bg-card p-3">
            <span className="flex items-center gap-2 font-semibold text-sm">
              <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
              {ASSISTANT_NODE_META[node].title}
            </span>
            <ul className="grid gap-1.5">
              {diff
                .filter((d) => d.node === node)
                .map((d) => {
                  const change = listChange(d)
                  return (
                    <li
                      key={d.path}
                      className="grid gap-0.5 text-xs sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-3"
                    >
                      <span className="text-muted-foreground">
                        {d.field === 'enabled' ? 'Estado' : d.label}
                      </span>
                      {change ? (
                        <span className="font-medium">{change}</span>
                      ) : d.field === 'enabled' ? (
                        <span className="font-medium">{d.after ? 'Encendido' : 'Apagado'}</span>
                      ) : (
                        <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
                          <span className="text-muted-foreground line-through decoration-muted-foreground/40">
                            {formatValue(d.field, d.before)}
                          </span>
                          <ArrowRight
                            className="size-3 shrink-0 text-muted-foreground"
                            aria-label="pasa a"
                          />
                          <span className="font-medium">{formatValue(d.field, d.after)}</span>
                        </span>
                      )}
                    </li>
                  )
                })}
            </ul>
          </li>
        )
      })}
    </ul>
  )
}
