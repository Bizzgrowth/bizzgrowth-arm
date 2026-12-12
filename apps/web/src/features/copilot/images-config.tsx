import {
  type CopilotImagesConfig,
  copilotImagesConfigSchema,
  defaultCopilotImagesConfig,
} from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { Clapperboard, Images, RotateCcw } from 'lucide-react'
import { type ReactNode, useEffect, useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { tenantQuery } from '@/features/settings/queries'
import { useUpdateTenant } from '@/features/settings/use-tenant-mutations'
import { toast } from '@/lib/toast'
import { copilotImagesQuery, useSaveCopilotImages } from './images-api'
import { ImagesPolicy, ImagesUsage } from './images-overview'

/*
 * «Imágenes con IA», dentro de Configuración › Notificaciones › Copiloto del equipo: el
 * interruptor de la inmobiliaria (además del permiso de cada persona), los topes diarios por persona
 * y por inmobiliaria, las fotos por envío («mándame todas las fotos»), los días que se guardan las
 * vistas previas nunca guardadas, el uso de hoy y el aviso «Foto editada con IA» de la ficha pública
 * (`publicSettings.ai_edited_notice`). Un solo «Guardar» para todo, como «Confirmar con emojis».
 * El tope diario de «Videos para estados y reels» vive aquí también (misma configuración),
 * en un bloque aparte porque NO depende del interruptor de imágenes con IA (no usa IA).
 */

type Draft = CopilotImagesConfig & { notice: boolean }
type NumberKey = 'memberDaily' | 'tenantDaily' | 'sendMax' | 'previewDays' | 'videoDaily'
type LimitSpec = { key: NumberKey; label: string; hint: string; unit: string; max: number }

const VIDEO_LIMIT: LimitSpec = {
  key: 'videoDaily',
  label: 'Videos por inmobiliaria al día',
  hint: 'Cada video ocupa el servidor unos segundos; los que no salen no cuentan.',
  unit: 'videos',
  max: 100,
}

const LIMITS: LimitSpec[] = [
  {
    key: 'memberDaily',
    label: 'Por persona al día',
    hint: 'Imágenes que cada persona puede crear o editar en 24 horas.',
    unit: 'imágenes',
    max: 200,
  },
  {
    key: 'tenantDaily',
    label: 'Por inmobiliaria al día',
    hint: 'Tope de todo el equipo en 24 horas: controla el gasto.',
    unit: 'imágenes',
    max: 2000,
  },
  {
    key: 'sendMax',
    label: 'Fotos por envío',
    hint: 'Máximo al pedir «mándame todas las fotos» (cuida la línea).',
    unit: 'fotos',
    max: 60,
  },
  {
    key: 'previewDays',
    label: 'Días de las vistas previas',
    hint: 'Las que nunca se guardaron se borran después de estos días.',
    unit: 'días',
    max: 365,
  },
]

const same = (a: Draft, b: Draft) => JSON.stringify(a) === JSON.stringify(b)
const configOf = ({ notice: _n, ...c }: Draft): CopilotImagesConfig => c

function Toggle({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string
  hint: ReactNode
  checked: boolean
  disabled?: boolean
  onChange: (v: boolean) => void
}) {
  const id = useId()
  return (
    <div className="flex items-start justify-between gap-3 rounded-xl border bg-card p-3">
      <div className="grid gap-0.5">
        <Label htmlFor={id} className="text-sm">
          {label}
        </Label>
        <p className="text-pretty text-muted-foreground text-xs">{hint}</p>
      </div>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </div>
  )
}

/** Número con su unidad; se puede borrar y escribir otro sin que salte (vacío = inválido). */
function LimitField({
  spec,
  value,
  onChange,
}: {
  spec: LimitSpec
  value: number
  onChange: (n: number) => void
}) {
  const id = useId()
  const [text, setText] = useState(String(value))
  // Cuando el valor cambia desde fuera (Restaurar, Descartar) se refleja en la caja.
  useEffect(() => {
    setText((t) => (Number(t) === value && t.trim() !== '' ? t : String(value)))
  }, [value])
  const invalid = !Number.isInteger(value) || value < 1 || value > spec.max
  return (
    <div className="grid content-start gap-1.5">
      <Label htmlFor={id} className="text-sm">
        {spec.label}
      </Label>
      <div className="flex items-center gap-2">
        <Input
          id={id}
          type="number"
          inputMode="numeric"
          min={1}
          max={spec.max}
          value={text}
          aria-invalid={invalid || undefined}
          aria-describedby={`${id}-hint`}
          className="w-24 tabular-nums"
          onChange={(e) => {
            setText(e.target.value)
            onChange(e.target.value.trim() === '' ? Number.NaN : e.target.valueAsNumber)
          }}
        />
        <span className="text-muted-foreground text-sm">{spec.unit}</span>
      </div>
      <p
        id={`${id}-hint`}
        className={
          invalid ? 'text-destructive text-xs' : 'text-pretty text-muted-foreground text-xs'
        }
      >
        {invalid ? `Escribe un número entero entre 1 y ${spec.max}.` : spec.hint}
      </p>
    </div>
  )
}

function Editor({ saved }: { saved: Draft }) {
  const [draft, setDraft] = useState(saved)
  const save = useSaveCopilotImages()
  const tenant = useUpdateTenant({ silentError: true })
  const parsed = copilotImagesConfigSchema.safeParse(configOf(draft))
  const dirty = !same(draft, saved)
  const defaults: Draft = { ...defaultCopilotImagesConfig(), notice: saved.notice }
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }))
  const busy = save.isPending || tenant.isPending

  const persist = async () => {
    if (!parsed.success) return
    try {
      await Promise.all([
        same({ ...draft, notice: saved.notice }, saved) ? null : save.mutateAsync(parsed.data),
        draft.notice === saved.notice
          ? null
          : tenant.mutateAsync({ publicSettings: { ai_edited_notice: draft.notice } }),
      ])
      toast.success('Imágenes con IA guardadas: rigen desde el próximo mensaje')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo guardar. Inténtalo de nuevo.')
    }
  }

  return (
    <div className="grid gap-4">
      <Toggle
        label="Permitir imágenes con IA"
        hint="Además, cada persona necesita su permiso «Crear y editar imágenes con IA» o «Analizar imágenes» (en su fila, arriba). Apagado, el copiloto responde que no está disponible."
        checked={draft.enabled}
        onChange={(enabled) => set({ enabled })}
      />
      <div className="grid gap-x-4 gap-y-5 sm:grid-cols-2 xl:grid-cols-4">
        {LIMITS.map((spec) => (
          <LimitField
            key={spec.key}
            spec={spec}
            value={draft[spec.key]}
            onChange={(n) => set({ [spec.key]: n })}
          />
        ))}
      </div>
      {draft.memberDaily > draft.tenantDaily && (
        <p role="status" className="rounded-xl bg-muted/60 px-3 py-2 text-xs">
          El tope por persona es mayor que el de la inmobiliaria: rige el de la inmobiliaria.
        </p>
      )}
      <Toggle
        label="Mostrar «Foto editada con IA» en la ficha pública"
        hint="Un aviso discreto sobre las fotos que el copiloto editó o creó con IA. Recomendado: es lo honesto con quien busca inmueble."
        checked={draft.notice}
        onChange={(notice) => set({ notice })}
      />
      <ImagesPolicy />
      <section
        aria-labelledby="copilot-videos-title"
        className="grid gap-3 rounded-xl border bg-card p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,17rem)] sm:items-start sm:gap-6"
      >
        <div className="grid gap-1">
          <h5 id="copilot-videos-title" className="flex items-center gap-2 font-medium text-sm">
            <Clapperboard className="size-4 text-primary" aria-hidden="true" />
            Videos para estados y reels
          </h5>
          <p className="text-pretty text-muted-foreground text-xs">
            «Hazme un video del 101»: el copiloto arma un video vertical con las fotos y los datos
            reales de la ficha y lo manda al chat. Lo hace nuestro servidor, sin IA ni costo por
            video, y funciona aunque las imágenes con IA estén apagadas.
          </p>
        </div>
        <LimitField
          spec={VIDEO_LIMIT}
          value={draft.videoDaily}
          onChange={(videoDaily) => set({ videoDaily })}
        />
      </section>
      <div className="flex flex-wrap items-center gap-2 border-t pt-4">
        <Button
          type="button"
          variant="ghost"
          className="-ml-2 mr-auto"
          onClick={() => setDraft(defaults)}
          disabled={same(draft, defaults)}
        >
          <RotateCcw aria-hidden="true" />
          Restaurar
        </Button>
        {/* En el celular, Descartar y Guardar comparten una fila con el mismo ancho. */}
        <div className="flex w-full gap-2 sm:w-auto">
          {dirty && (
            <Button
              type="button"
              variant="outline"
              className="flex-1 sm:flex-none"
              onClick={() => setDraft(saved)}
            >
              Descartar
            </Button>
          )}
          <Button
            type="button"
            className="flex-1 sm:flex-none"
            onClick={() => void persist()}
            disabled={!dirty || !parsed.success}
            loading={busy}
          >
            Guardar
          </Button>
        </div>
      </div>
    </div>
  )
}

export function CopilotImagesConfigCard() {
  const q = useQuery(copilotImagesQuery())
  const t = useQuery(tenantQuery)
  const notice = t.data?.publicSettings.ai_edited_notice ?? false
  return (
    <section aria-labelledby="copilot-images-title" className="grid gap-3 border-t pt-5">
      <div className="grid gap-1">
        <h4 id="copilot-images-title" className="flex items-center gap-2 font-medium">
          <Images className="size-4 text-primary" aria-hidden="true" />
          Imágenes con IA
        </h4>
        <p className="text-pretty text-muted-foreground text-sm">
          Las personas autorizadas pueden pedirle al copiloto que retoque, embellezca o cree
          imágenes (con Gemini Image). Todo llega primero como vista previa en el chat; guardarla en
          una publicación pide su SÍ. Las imágenes llevan una marca invisible (SynthID).
        </p>
      </div>
      {q.isPending || t.isPending ? (
        <Skeleton className="h-64 w-full rounded-xl" />
      ) : q.isError ? (
        <p className="text-destructive text-sm">{q.error.message}</p>
      ) : (
        <>
          <ImagesUsage state={q.data} />
          <Editor
            key={`${q.data.updatedAt ?? 'por-defecto'}-${notice}`}
            saved={{ ...q.data.config, notice }}
          />
        </>
      )}
    </section>
  )
}
