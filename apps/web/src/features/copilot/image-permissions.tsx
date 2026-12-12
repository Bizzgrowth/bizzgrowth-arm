import { COPILOT_IMAGE_USD_1K } from '@inmobiliaria/contracts'
import { ChevronDown, Info, ScanSearch, WandSparkles } from 'lucide-react'
import { type ComponentType, useId, useState } from 'react'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import type { ImagePermission } from './images-api'

/*
 * Los dos permisos de imágenes de cada persona del copiloto (apagados por defecto), en la
 * fila de la lista y en «Agregar persona»: «Crear y editar imágenes con IA» (es el que gasta saldo)
 * y «Analizar imágenes» (solo texto, centavos). Cada uno con su explicación de una línea y su costo
 * aproximado; si puede crear pero no hacer cambios, se avisa que no podrá guardarlas.
 */

const usd = (n: number) => n.toLocaleString('es-CO', { maximumFractionDigits: 3 })

export const PERMISSIONS: {
  permission: ImagePermission
  label: string
  hint: string
  cost: string
  icon: ComponentType<{ className?: string }>
}[] = [
  {
    permission: 'canImages',
    label: 'Crear y editar imágenes con IA',
    hint: 'Generar, retocar y embellecer fotos.',
    cost: `≈ US$ ${usd(COPILOT_IMAGE_USD_1K)}–0,05 por imagen`,
    icon: WandSparkles,
  },
  {
    permission: 'canAnalyze',
    label: 'Analizar imágenes',
    hint: 'Describir o revisar una foto y sugerir un prompt.',
    cost: 'Solo texto: centavos',
    icon: ScanSearch,
  },
]

function PermissionSwitch({
  label,
  hint,
  cost,
  icon: Icon,
  checked,
  disabled,
  name,
  showHint,
  onChange,
}: (typeof PERMISSIONS)[number] & {
  checked: boolean
  disabled?: boolean
  /** Nombre de la persona (nombre accesible del interruptor en la lista). */
  name?: string
  /** Celular: el texto explicativo puede ir plegado (desde sm siempre se ve). */
  showHint: boolean
  onChange: (v: boolean) => void
}) {
  const id = useId()
  return (
    <div
      className={cn(
        'flex min-w-0 items-start gap-2.5 px-3 py-2 transition-colors sm:py-2.5',
        checked ? 'bg-primary/[0.05]' : 'bg-card',
      )}
    >
      <Icon
        className={cn(
          'mt-0.5 size-4 shrink-0 transition-colors',
          checked ? 'text-primary' : 'text-muted-foreground',
        )}
        aria-hidden="true"
      />
      <div className="grid min-w-0 flex-1 gap-0.5">
        <Label htmlFor={id} className="block text-xs leading-snug">
          {name && <span className="sr-only">{`${name}: `}</span>}
          {label}
        </Label>
        <p
          id={`${id}-hint`}
          className={cn(
            'text-pretty text-[0.6875rem] text-muted-foreground leading-snug sm:block',
            !showHint && 'hidden',
          )}
        >
          {/* En el celular el costo sigue al texto (una línea menos); desde sm va debajo. */}
          {hint} <span className="sm:block">{cost}.</span>
        </p>
      </div>
      <Switch
        id={id}
        aria-describedby={`${id}-hint`}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
        className="mt-0.5"
      />
    </div>
  )
}

export function ImagePermissions({
  value,
  canEdit,
  disabled,
  name,
  onChange,
  collapsible = false,
  className,
}: {
  value: Record<ImagePermission, boolean>
  /** «Consultar y hacer cambios»: sin él, las imágenes quedan como vista previa. */
  canEdit: boolean
  disabled?: boolean
  name?: string
  onChange: (key: ImagePermission, v: boolean) => void
  /** Lista de personas: en el celular las explicaciones van plegadas tras «Qué hace cada una». */
  collapsible?: boolean
  className?: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <div className={cn('grid gap-2', className)}>
      {/* Un solo bloque: en el celular uno debajo del otro; desde sm, lado a lado. */}
      <div className="grid divide-y overflow-hidden rounded-lg border sm:grid-cols-2 sm:divide-x sm:divide-y-0">
        {PERMISSIONS.map((p) => (
          <PermissionSwitch
            key={p.permission}
            {...p}
            name={name}
            checked={value[p.permission]}
            showHint={!collapsible || open}
            disabled={disabled}
            onChange={(v) => onChange(p.permission, v)}
          />
        ))}
        {collapsible && (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className="flex items-center justify-between gap-2 bg-card px-3 py-1.5 text-left text-muted-foreground text-xs transition-colors hover:text-foreground sm:hidden"
          >
            <span>{open ? 'Ocultar qué hace cada una' : 'Qué hace cada una'}</span>
            <ChevronDown
              className={cn('size-3.5 transition-transform', open && 'rotate-180')}
              aria-hidden="true"
            />
          </button>
        )}
      </div>
      {value.canImages && !canEdit && (
        <p className="flex items-start gap-1.5 text-[0.6875rem] text-muted-foreground leading-snug">
          <Info className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          <span className="text-pretty">
            Puede crear vistas previas; para guardarlas en una publicación necesita además
            «Consultar y hacer cambios».
          </span>
        </p>
      )}
    </div>
  )
}
