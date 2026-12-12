import {
  AI_CHAIN_MAX,
  type AiChainLink,
  type AiProvider,
  type AiProviderStatus,
} from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, Plus, RotateCcw, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { ApiError } from '@/lib/api-client'
import { toast } from '@/lib/toast'
import { aiModelsQuery, aiRoutingQuery, useSaveRouting } from './api'
import { ModelOptions } from './model-options'

type Draft = { provider: AiProvider | ''; model: string }

const rowLabel = (i: number) => (i === 0 ? 'Principal' : `Respaldo ${i}`)

function ChainRow({
  index,
  link,
  usable,
  count,
  error,
  onChange,
  onMove,
  onRemove,
}: {
  index: number
  link: Draft
  usable: AiProviderStatus[]
  count: number
  error?: string
  onChange: (l: Draft) => void
  onMove: (dir: -1 | 1) => void
  onRemove: () => void
}) {
  const models = useQuery(aiModelsQuery(link.provider as AiProvider, link.provider !== ''))
  return (
    <li className="grid gap-2 rounded-xl border p-3">
      <div className="flex items-center justify-between gap-2">
        <Badge variant={index === 0 ? 'default' : 'soft'}>{rowLabel(index)}</Badge>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Subir ${rowLabel(index)}`}
            disabled={index === 0}
            onClick={() => onMove(-1)}
          >
            <ArrowUp aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Bajar ${rowLabel(index)}`}
            disabled={index === count - 1}
            onClick={() => onMove(1)}
          >
            <ArrowDown aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Quitar ${rowLabel(index)}`}
            onClick={onRemove}
          >
            <X aria-hidden="true" />
          </Button>
        </div>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <Select
          value={link.provider || undefined}
          onValueChange={(v) => onChange({ provider: v as AiProvider, model: '' })}
        >
          <SelectTrigger aria-label={`Proveedor de ${rowLabel(index)}`}>
            <SelectValue placeholder="Proveedor" />
          </SelectTrigger>
          <SelectContent>
            {usable.map((p) => (
              <SelectItem key={p.provider} value={p.provider}>
                {p.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {link.provider && models.isPending ? (
          <Skeleton className="h-10 w-full" />
        ) : (
          <Select
            value={link.model || undefined}
            onValueChange={(v) => onChange({ ...link, model: v })}
            disabled={!link.provider}
          >
            <SelectTrigger aria-label={`Modelo de ${rowLabel(index)}`}>
              <SelectValue placeholder="Modelo" />
            </SelectTrigger>
            <SelectContent>
              <ModelOptions
                provider={link.provider as AiProvider}
                models={models.data?.models ?? []}
                describe={(m) => m.id}
              />
            </SelectContent>
          </Select>
        )}
      </div>
      {error && <p className="text-destructive text-xs">{error}</p>}
    </li>
  )
}

/** Cadena de respaldo: el principal y hasta 3 respaldos, en orden. */
export function ChainEditor({ providers }: { providers: AiProviderStatus[] }) {
  const routing = useQuery(aiRoutingQuery)
  const save = useSaveRouting()
  const [draft, setDraft] = useState<Draft[]>([])
  const [errors, setErrors] = useState<Record<number, string>>({})
  useEffect(() => {
    if (routing.data) setDraft(routing.data.chain.map((l) => ({ ...l })))
  }, [routing.data])
  const usable = providers.filter((p) => p.hasKey && p.enabled)
  const complete = draft.every((l) => l.provider && l.model)

  const persist = (chain: AiChainLink[]) =>
    save.mutate(
      { chain },
      {
        onSuccess: () => {
          setErrors({})
          toast.success(chain.length ? 'Cadena guardada' : 'Se usará la configuración del servidor')
        },
        onError: (err) => {
          const next: Record<number, string> = {}
          const details = err instanceof ApiError && Array.isArray(err.details) ? err.details : []
          for (const d of details as { path?: unknown[]; message?: string }[]) {
            const i = d.path?.[1]
            if (typeof i === 'number') next[i] = d.message ?? 'Revisa este eslabón'
          }
          setErrors(next)
          if (!Object.keys(next).length) toast.error(err.message)
        },
      },
    )
  const move = (i: number, dir: -1 | 1) =>
    setDraft((d) => {
      const n = [...d]
      const j = i + dir
      const a = n[i]
      const b = n[j]
      if (!a || !b) return d
      n[i] = b
      n[j] = a
      return n
    })

  return (
    <Card className="gap-4 p-5">
      <div className="grid gap-1">
        <h2 className="font-display font-semibold text-lg">Cadena de respaldo</h2>
        <p className="text-muted-foreground text-sm">
          La IA responde con el principal. Si falla (se cae, no tiene saldo o tarda demasiado),
          responde el siguiente, en el mismo mensaje y sin que el cliente lo note. Si fallan todos,
          al cliente no se le envía nada y el equipo recibe un aviso.
        </p>
      </div>
      {routing.isPending ? (
        <Skeleton className="h-24 w-full" />
      ) : (
        <>
          {routing.data?.source === 'environment' && draft.length === 0 && (
            <p className="rounded-xl bg-muted/60 px-3 py-2.5 text-sm">
              Ahora la IA usa la configuración del servidor. Agrega un modelo para manejarla desde
              aquí.
            </p>
          )}
          {routing.data?.warnings.map((w) => (
            <p key={w} className="text-sm text-warning-foreground dark:text-warning">
              {w}
            </p>
          ))}
          <ol className="grid gap-2">
            {draft.map((l, i) => (
              <ChainRow
                // biome-ignore lint/suspicious/noArrayIndexKey: la posición ES la identidad del eslabón
                key={i}
                index={i}
                link={l}
                usable={usable}
                count={draft.length}
                error={errors[i]}
                onChange={(next) => setDraft((d) => d.map((x, j) => (j === i ? next : x)))}
                onMove={(dir) => move(i, dir)}
                onRemove={() => setDraft((d) => d.filter((_, j) => j !== i))}
              />
            ))}
          </ol>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              disabled={draft.length >= AI_CHAIN_MAX || usable.length === 0}
              onClick={() => setDraft((d) => [...d, { provider: '', model: '' }])}
            >
              <Plus aria-hidden="true" />
              {draft.length === 0 ? 'Agregar principal' : 'Agregar respaldo'}
            </Button>
            <Button
              disabled={!complete || draft.length === 0}
              loading={save.isPending}
              onClick={() => persist(draft as AiChainLink[])}
            >
              Guardar cadena
            </Button>
            {routing.data?.source === 'database' && (
              <Button variant="ghost" onClick={() => persist([])} disabled={save.isPending}>
                <RotateCcw aria-hidden="true" />
                Usar la del servidor
              </Button>
            )}
          </div>
          {usable.length === 0 && (
            <p className="text-muted-foreground text-xs">
              Conecta al menos un proveedor para armar la cadena.
            </p>
          )}
        </>
      )}
    </Card>
  )
}
