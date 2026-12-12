import type { AiImageRouting } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, Images, ShieldCheck, Sparkles, Trash2 } from 'lucide-react'
import { useId, useState } from 'react'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { toast } from '@/lib/toast'
import { aiImageRoutingQuery, useSaveImageRouting } from './api'
import { formatUsd } from './format'

/*
 * Consola › IA › «Modelo para imágenes»: el modelo de Gemini Image con que el copiloto
 * edita y crea imágenes y su respaldo. Aparte de la cadena de texto (que empieza por DeepSeek): un
 * modelo de texto no hace imágenes. Al guardar, la API prueba cada modelo con una llamada real
 * mínima y responde 400 con el motivo si alguno no contesta. Sin modelo, las imágenes no funcionan
 * y el copiloto dice que falta configurarlo en la consola (nunca se supone uno).
 */

const NONE = '__sin-respaldo__'

type Option = { id: string; label: string; disabled: boolean; price: number | null }

/** Disponibles con la clave, más los guardados y sugeridos aunque Google ya no los liste. */
function optionsOf(r: AiImageRouting): Option[] {
  const price = (id: string) => r.prices.find((p) => p.model === id)?.usdPerImage ?? null
  const list: Option[] = r.available.map((m) => ({
    id: m.id,
    label: m.label,
    disabled: m.available === false,
    price: price(m.id),
  }))
  for (const id of [...r.models, ...r.suggested]) {
    if (!list.some((o) => o.id === id))
      list.push({ id, label: id, disabled: false, price: price(id) })
  }
  return list
}

const priceText = (n: number | null) => (n === null ? 'sin precio' : `≈ ${formatUsd(n)} por imagen`)

function ModelSelect({
  label,
  hint,
  value,
  options,
  exclude,
  optional,
  onChange,
}: {
  label: string
  hint: string
  value: string
  options: Option[]
  exclude?: string
  optional?: boolean
  onChange: (v: string) => void
}) {
  const id = useId()
  const current = options.find((o) => o.id === value)
  return (
    <div className="grid min-w-0 content-start gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value || (optional ? NONE : undefined)} onValueChange={onChange}>
        <SelectTrigger id={id} className="w-full min-w-0">
          <SelectValue placeholder="Elige un modelo" />
        </SelectTrigger>
        <SelectContent>
          {optional && (
            <>
              <SelectItem value={NONE}>Sin respaldo</SelectItem>
              <SelectSeparator />
            </>
          )}
          {options.map((o) => (
            <SelectItem key={o.id} value={o.id} disabled={o.disabled || o.id === exclude}>
              {o.label === o.id ? o.id : `${o.label} · ${o.id}`}
              <span className="ml-1 text-muted-foreground text-xs">
                · {o.disabled ? 'no responde con esta clave' : priceText(o.price)}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="text-muted-foreground text-xs">
        {current ? `${priceText(current.price)} (1K). ${hint}` : hint}
      </p>
    </div>
  )
}

function Editor({ routing }: { routing: AiImageRouting }) {
  const save = useSaveImageRouting()
  const [main, setMain] = useState(routing.models[0] ?? '')
  const [backup, setBackup] = useState(routing.models[1] ?? '')
  const [error, setError] = useState<string | null>(null)
  const [removing, setRemoving] = useState(false)
  const options = optionsOf(routing)
  const models = [main, backup].filter(Boolean)
  const dirty = JSON.stringify(models) !== JSON.stringify(routing.models.slice(0, 2))
  const none = routing.source === 'none'

  const persist = (next: string[]) =>
    save.mutate(
      { models: next },
      {
        onSuccess: () => {
          setError(null)
          setRemoving(false)
          toast.success(
            next.length
              ? 'Modelo para imágenes verificado y guardado'
              : 'Modelo quitado: las imágenes con IA quedan sin funcionar',
          )
        },
        onError: (err) => {
          setRemoving(false)
          setError(err.message)
        },
      },
    )

  return (
    <div className="grid gap-4">
      {none && !main && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/40 bg-warning/5 px-3 py-2.5">
          <p className="flex min-w-0 flex-1 items-start gap-2 text-sm">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
            <span className="text-pretty">
              Sin modelo: las imágenes con IA no funcionan y el copiloto responde que falta
              configurarlo en la consola.
            </span>
          </p>
          {routing.suggested.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setMain(routing.suggested[0] ?? '')
                setBackup(routing.suggested[1] ?? '')
              }}
            >
              <Sparkles aria-hidden="true" />
              Usar la sugerencia
            </Button>
          )}
        </div>
      )}
      {routing.warnings.map((w) => (
        <p key={w} className="text-sm text-warning-foreground dark:text-warning">
          {w}
        </p>
      ))}
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <ModelSelect
          label="Modelo principal"
          hint="Con este se hacen las imágenes."
          value={main}
          options={options}
          exclude={backup}
          onChange={(v) => {
            setMain(v)
            setError(null)
          }}
        />
        <ModelSelect
          label="Modelo de respaldo"
          hint="Solo si el principal falla o no tiene saldo."
          value={backup}
          options={options}
          exclude={main}
          optional
          onChange={(v) => {
            setBackup(v === NONE ? '' : v)
            setError(null)
          }}
        />
      </div>
      {error && (
        <p
          role="alert"
          className="rounded-xl bg-destructive/8 px-3 py-2.5 text-destructive text-sm"
        >
          {error}
        </p>
      )}
      <p className="flex items-start gap-2 rounded-xl bg-muted/50 px-3 py-2.5 text-muted-foreground text-xs">
        <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-success" aria-hidden="true" />
        <span className="text-pretty">
          Todas las imágenes de Gemini llevan SynthID, una marca invisible que indica que se
          hicieron con IA. En la prueba real no apareció ninguna marca visible.
        </span>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {routing.source === 'database' && (
          <Button
            variant="ghost"
            className="-ml-2 mr-auto"
            onClick={() => setRemoving(true)}
            disabled={save.isPending}
          >
            <Trash2 aria-hidden="true" />
            Quitar modelo
          </Button>
        )}
        <div className="flex w-full gap-2 sm:ml-auto sm:w-auto">
          {dirty && routing.models.length > 0 && (
            <Button
              variant="outline"
              className="flex-1 sm:flex-none"
              onClick={() => {
                setMain(routing.models[0] ?? '')
                setBackup(routing.models[1] ?? '')
                setError(null)
              }}
            >
              Descartar
            </Button>
          )}
          <Button
            className="flex-1 sm:flex-none"
            disabled={!main || !dirty}
            loading={save.isPending && !removing}
            onClick={() => persist(models)}
          >
            {save.isPending && !removing ? 'Verificando…' : 'Verificar y guardar'}
          </Button>
        </div>
      </div>
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        destructive
        title="¿Quitar el modelo para imágenes?"
        description="Las imágenes con IA dejan de funcionar en todas las inmobiliarias hasta que elijas otro modelo."
        confirmLabel="Quitar"
        loading={save.isPending}
        onConfirm={() => persist([])}
      />
    </div>
  )
}

export function ImageModelSection() {
  const q = useQuery(aiImageRoutingQuery)
  return (
    <Card className="gap-4 p-5">
      <div className="grid gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="flex items-center gap-2 font-display font-semibold text-lg">
            <Images className="size-5 text-primary" aria-hidden="true" />
            Modelo para imágenes
          </h2>
          <Badge variant="soft">Gemini Image</Badge>
        </div>
        <p className="text-pretty text-muted-foreground text-sm">
          Con este modelo el copiloto del equipo retoca, embellece y crea imágenes; si falla, usa el
          respaldo. Va aparte de la cadena de texto: un modelo de texto no hace imágenes. Al guardar
          se prueba cada modelo con una llamada real.
        </p>
      </div>
      {q.isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : q.isError ? (
        <p className="text-destructive text-sm">{q.error.message}</p>
      ) : (
        <>
          <Editor
            key={`${q.data.updatedAt ?? 'sin-modelo'}-${q.data.models.join(',')}`}
            routing={q.data}
          />
          {q.data.updatedAt && (
            <p className="text-muted-foreground text-xs">
              Guardado el{' '}
              {new Date(q.data.updatedAt).toLocaleString('es-CO', {
                dateStyle: 'medium',
                timeStyle: 'short',
              })}
            </p>
          )}
        </>
      )}
    </Card>
  )
}
