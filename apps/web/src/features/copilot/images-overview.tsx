import type { CopilotImagesState } from '@inmobiliaria/contracts'
import { Ban, Check } from 'lucide-react'
import { cn } from '@/lib/utils'

/*
 * Partes de solo lectura de «Imágenes con IA»: el uso de hoy (imágenes y costo aproximado,
 * contra el tope de la inmobiliaria) y la política de lo que se puede y no se puede pedir.
 */

const usd = (n: number, max = 2) =>
  `US$ ${n.toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: max })}`

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="grid min-w-0 content-start gap-0.5">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="truncate font-display font-semibold text-lg tabular-nums leading-tight">
        {value}
      </dd>
      {hint && <dd className="text-muted-foreground text-xs">{hint}</dd>}
    </div>
  )
}

/** Uso de las últimas 24 h con su barra frente al tope diario de la inmobiliaria. */
export function ImagesUsage({ state }: { state: CopilotImagesState }) {
  const cap = state.config.tenantDaily
  const ratio = cap > 0 ? Math.min(1, state.usedToday / cap) : 0
  const tone = ratio >= 1 ? 'bg-destructive' : ratio >= 0.8 ? 'bg-warning' : 'bg-primary'
  return (
    <section
      aria-label="Uso de hoy"
      className="grid gap-3 rounded-xl border bg-muted/30 p-3 sm:p-4"
    >
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
        <Stat
          label="Imágenes hoy"
          value={`${state.usedToday.toLocaleString('es-CO')} de ${cap.toLocaleString('es-CO')}`}
          hint="Últimas 24 horas"
        />
        <Stat label="Costo de hoy" value={`≈ ${usd(state.costTodayUsd)}`} hint="Aproximado" />
        <Stat
          label="Precio por imagen"
          value={`≈ ${usd(state.usdPerImage, 3)}`}
          hint="Imagen 1K de Gemini"
        />
      </dl>
      <div
        role="progressbar"
        aria-label="Imágenes de hoy frente al tope de la inmobiliaria"
        aria-valuemin={0}
        aria-valuemax={cap}
        aria-valuenow={state.usedToday}
        className="h-1.5 overflow-hidden rounded-full bg-muted"
      >
        <div
          className={cn(
            'h-full origin-left rounded-full transition-transform duration-500 motion-reduce:transition-none',
            tone,
          )}
          style={{ transform: `scaleX(${Math.max(0.01, ratio)})` }}
        />
      </div>
    </section>
  )
}

const ALLOWED = [
  'Luz, color y enderezar',
  'Cambiar el cielo',
  'Despejar y ordenar el espacio',
  'Amoblado virtual (virtual staging)',
]
const NEVER = [
  'Contenido sexual, violento o de odio',
  'Menores de edad o personas reales',
  'Marcas y logos ajenos',
  'Agregar lo que no existe u ocultar defectos en fotos de una publicación',
]

/** Qué se puede pedir y qué no (la API y el modelo lo hacen cumplir; aquí se explica). */
export function ImagesPolicy() {
  return (
    <section aria-label="Qué se puede pedir" className="grid gap-3 sm:grid-cols-2">
      <div className="grid content-start gap-2 rounded-xl border p-3">
        <h5 className="font-medium text-sm">Se puede (queda marcada «editada con IA»)</h5>
        <ul className="grid gap-1.5">
          {ALLOWED.map((t) => (
            <li key={t} className="flex items-start gap-2 text-muted-foreground text-xs">
              <Check className="mt-px size-3.5 shrink-0 text-success" aria-hidden="true" />
              <span className="text-pretty">{t}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="grid content-start gap-2 rounded-xl border p-3">
        <h5 className="font-medium text-sm">Nunca</h5>
        <ul className="grid gap-1.5">
          {NEVER.map((t) => (
            <li key={t} className="flex items-start gap-2 text-muted-foreground text-xs">
              <Ban className="mt-px size-3.5 shrink-0 text-destructive" aria-hidden="true" />
              <span className="text-pretty">{t}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
