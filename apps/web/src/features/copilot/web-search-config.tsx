import {
  type CopilotWebConfig,
  type CopilotWebState,
  copilotWebConfigSchema,
} from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { Globe, TriangleAlert } from 'lucide-react'
import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { toast } from '@/lib/toast'
import { copilotWebQuery, useSaveCopilotWeb } from './web-api'

/*
 * «Búsqueda en internet», dentro de Configuración › Notificaciones › Copiloto del equipo:
 * interruptor (apagado por defecto), tope diario de la inmobiliaria, uso de hoy y el estado real
 * del buscador del servidor («sin servicio» si no está configurado). Solo el equipo: el Empleado IA
 * de clientes nunca busca en internet. Un solo «Guardar», como «Imágenes con IA».
 */

const MAX = 500

function Editor({ state }: { state: CopilotWebState }) {
  const saved = state.config
  const [draft, setDraft] = useState<CopilotWebConfig>(saved)
  const [text, setText] = useState(String(saved.tenantDaily))
  const save = useSaveCopilotWeb()
  const switchId = useId()
  const capId = useId()
  const parsed = copilotWebConfigSchema.safeParse(draft)
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved)
  const invalid = !parsed.success

  const persist = async () => {
    if (!parsed.success) return
    try {
      await save.mutateAsync(parsed.data)
      toast.success('Búsqueda en internet guardada: rige desde el próximo mensaje')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo guardar. Inténtalo de nuevo.')
    }
  }

  return (
    <div className="grid gap-4">
      <div className="flex items-start justify-between gap-3 rounded-xl border bg-card p-3">
        <div className="grid gap-0.5">
          <Label htmlFor={switchId} className="text-sm">
            Permitir búsqueda en internet
          </Label>
          <p className="text-pretty text-muted-foreground text-xs">
            Cualquier persona autorizada del copiloto podrá pedirla. Apagada, el copiloto responde
            que no está disponible y no inventa datos de afuera.
          </p>
        </div>
        <Switch
          id={switchId}
          checked={draft.enabled}
          onCheckedChange={(enabled) => setDraft((d) => ({ ...d, enabled }))}
        />
      </div>
      <div className="grid content-start gap-1.5 sm:max-w-xs">
        <Label htmlFor={capId} className="text-sm">
          Búsquedas por inmobiliaria al día
        </Label>
        <div className="flex items-center gap-2">
          <Input
            id={capId}
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX}
            value={text}
            aria-invalid={invalid || undefined}
            aria-describedby={`${capId}-hint`}
            className="w-24 tabular-nums"
            onChange={(e) => {
              setText(e.target.value)
              const n = e.target.value.trim() === '' ? Number.NaN : e.target.valueAsNumber
              setDraft((d) => ({ ...d, tenantDaily: n }))
            }}
          />
          <span className="text-muted-foreground text-sm">búsquedas</span>
        </div>
        <p
          id={`${capId}-hint`}
          className={invalid ? 'text-destructive text-xs' : 'text-muted-foreground text-xs'}
        >
          {invalid
            ? `Escribe un número entero entre 1 y ${MAX}.`
            : 'Todo el equipo en 24 horas. Cada búsqueda usa una llamada a la IA ya configurada.'}
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
        {dirty && (
          <Button
            type="button"
            variant="outline"
            className="flex-1 sm:flex-none"
            onClick={() => {
              setDraft(saved)
              setText(String(saved.tenantDaily))
            }}
          >
            Descartar
          </Button>
        )}
        <Button
          type="button"
          className="flex-1 sm:flex-none"
          onClick={() => void persist()}
          disabled={!dirty || invalid}
          loading={save.isPending}
        >
          Guardar
        </Button>
      </div>
    </div>
  )
}

function Status({ state }: { state: CopilotWebState }) {
  if (!state.service) {
    return (
      <p
        role="status"
        className="flex items-start gap-2 rounded-xl bg-warning/10 px-3 py-2 text-xs"
      >
        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
        Sin servicio: el buscador del servidor no está configurado. Aunque la enciendas, el copiloto
        dirá que no está disponible hasta que el equipo técnico lo active.
      </p>
    )
  }
  const cap = state.config.tenantDaily
  return (
    <p role="status" className="rounded-xl bg-muted/60 px-3 py-2 text-xs tabular-nums">
      Hoy: {state.usedToday.toLocaleString('es-CO')} de {cap.toLocaleString('es-CO')} búsquedas
      (últimas 24 horas).
    </p>
  )
}

export function CopilotWebSearchCard() {
  const q = useQuery(copilotWebQuery())
  return (
    <section aria-labelledby="copilot-web-title" className="grid gap-3 border-t pt-5">
      <div className="grid gap-1">
        <h4 id="copilot-web-title" className="flex items-center gap-2 font-medium">
          <Globe className="size-4 text-primary" aria-hidden="true" />
          Búsqueda en internet
        </h4>
        <p className="text-pretty text-muted-foreground text-sm">
          El equipo le puede preguntar al copiloto cosas de afuera («¿a cuánto está el m² en Chía?»,
          «busca proyectos de la competencia en Chía») y responde en pocas líneas citando las
          fuentes. Usa un buscador propio y gratuito; los clientes nunca tienen esta función.
        </p>
      </div>
      {q.isPending ? (
        <Skeleton className="h-40 w-full rounded-xl" />
      ) : q.isError ? (
        <p className="text-destructive text-sm">{q.error.message}</p>
      ) : (
        <>
          <Status state={q.data} />
          <Editor key={q.data.updatedAt ?? 'por-defecto'} state={q.data} />
        </>
      )}
    </section>
  )
}
