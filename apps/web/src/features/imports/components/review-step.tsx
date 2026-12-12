import {
  type DataImport,
  IMPORT_FIELDS,
  type ImportDuplicateMode,
  type ImportMapping,
  type ImportPreview,
} from '@inmobiliaria/contracts'
import { AlertTriangle, ArrowLeft, CheckCircle2, Loader2, Upload } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { LeadAuthorizationField } from '@/features/leads/components/lead-authorization-field'
import { isApiError } from '@/lib/api-client'
import { cn } from '@/lib/utils'
import { useConfirmImport } from '../api'
import { ENTITY_COPY } from '../search'
import { ErrorTable } from './error-table'
import { Stat } from './stat'

const n = (v: number) => v.toLocaleString('es-CO')

/** Paso 3: resultado de la vista previa, qué hacer con duplicados y confirmar. */
export function ReviewStep({
  imp,
  mapping,
  preview,
  onBack,
}: {
  imp: DataImport
  mapping: ImportMapping
  preview: ImportPreview
  onBack: () => void
}) {
  const confirm = useConfirmImport(imp.id)
  const [mode, setMode] = useState<ImportDuplicateMode>('skip')
  const [authorized, setAuthorized] = useState(false)
  const [authError, setAuthError] = useState<string>()
  const [error, setError] = useState<string | null>(null)
  const isLeads = imp.entity === 'leads'
  const copy = ENTITY_COPY[imp.entity]
  const blocked = preview.missingRequired.length > 0 || preview.validRows === 0
  const toImport = mode === 'skip' ? preview.validRows - preview.existing : preview.validRows
  const fieldLabel = (key: string | null) =>
    key ? (IMPORT_FIELDS[imp.entity].find((f) => f.key === key)?.label ?? key) : null

  const submit = () => {
    setError(null)
    if (isLeads && !authorized) {
      setAuthError('Confirma que tienes la autorización de los titulares para importarlos')
      return
    }
    confirm.mutate(
      { mapping, duplicateMode: mode, ...(isLeads ? { dataAuthorization: true as const } : {}) },
      {
        onError: (e) => setError(isApiError(e) ? e.message : 'No se pudo iniciar la importación'),
      },
    )
  }

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Filas en el archivo" value={n(preview.totalRows)} />
        <Stat label="Listas para importar" value={n(preview.validRows)} tone="success" />
        <Stat
          label="Con errores (se omiten)"
          value={n(preview.invalidRows)}
          tone={preview.invalidRows ? 'destructive' : 'default'}
        />
        <Stat
          label={isLeads ? 'Ya existen / excluidos' : 'Ya existen'}
          value={isLeads ? `${n(preview.existing)} / ${n(preview.excluded)}` : n(preview.existing)}
          tone={preview.existing ? 'warning' : 'default'}
        />
      </div>

      {preview.missingRequired.length > 0 && (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
          Asigna una columna a: {preview.missingRequired.join(', ')}. Vuelve al paso anterior.
        </p>
      )}

      {preview.errors.length > 0 ? (
        <ErrorTable
          errors={preview.errors.map((e) => ({ ...e, fieldLabel: fieldLabel(e.field) }))}
          truncated={preview.errorsTruncated}
          total={preview.invalidRows}
        />
      ) : (
        <p className="flex items-center gap-2 rounded-xl border border-success/30 bg-success/5 p-4 text-sm">
          <CheckCircle2 className="size-4 shrink-0 text-success" aria-hidden="true" />
          Todas las filas cumplen las reglas de {copy.plural}.
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Si ya existen en tu inmobiliaria</CardTitle>
          <CardDescription>
            {imp.entity === 'properties'
              ? 'Se reconocen por el código (PROP-…) o por título, dirección y ciudad.'
              : imp.entity === 'owners'
                ? 'Se reconocen por el celular.'
                : 'Se reconocen por el celular o el correo.'}
          </CardDescription>
        </CardHeader>
        <fieldset className="grid gap-2 px-5 sm:grid-cols-2">
          <legend className="sr-only">Qué hacer con los duplicados</legend>
          {(
            [
              ['skip', 'Omitirlos', 'No se tocan los que ya existen (recomendado).'],
              ['update', 'Actualizarlos', 'Se cambian solo los datos que trae cada fila.'],
            ] as const
          ).map(([value, title, text]) => (
            <label
              key={value}
              className={cn(
                'grid cursor-pointer grid-cols-[auto_minmax(0,1fr)] gap-x-3 rounded-xl border p-4 transition-colors',
                'has-focus-visible:ring-[3px] has-focus-visible:ring-ring/20',
                mode === value ? 'border-primary bg-primary/5' : 'hover:bg-muted/40',
              )}
            >
              <input
                type="radio"
                name="duplicate-mode"
                value={value}
                checked={mode === value}
                onChange={() => setMode(value)}
                className="mt-1 size-4 accent-primary"
              />
              <span className="font-medium text-sm">{title}</span>
              <span className="col-start-2 text-muted-foreground text-xs">{text}</span>
            </label>
          ))}
        </fieldset>

        {isLeads && (
          <div className="px-5">
            <LeadAuthorizationField
              checked={authorized}
              onCheckedChange={(v) => {
                setAuthorized(v)
                if (v) setAuthError(undefined)
              }}
              error={authError}
            />
            <p className="mt-2 text-muted-foreground text-xs">
              La declaración se guarda como evidencia por cada cliente importado. Los contactos
              excluidos o que revocaron su autorización no se importan.
            </p>
          </div>
        )}

        {error && (
          <p
            role="alert"
            className="mx-5 rounded-lg bg-destructive/10 px-3 py-2 text-destructive text-sm"
          >
            {error}
          </p>
        )}

        <CardFooter className="flex-col-reverse gap-2 sm:flex-row sm:justify-between">
          <Button variant="ghost" className="w-full sm:w-auto" onClick={onBack}>
            <ArrowLeft aria-hidden="true" />
            Volver a las columnas
          </Button>
          <Button
            className="w-full sm:w-auto"
            disabled={blocked || confirm.isPending}
            onClick={submit}
          >
            {confirm.isPending ? (
              <Loader2 className="animate-spin" aria-hidden="true" />
            ) : (
              <Upload aria-hidden="true" />
            )}
            {mode === 'skip' && preview.existing > 0
              ? `Importar ${n(Math.max(0, toImport))} nuevos`
              : `Importar ${n(preview.validRows)} filas`}
          </Button>
        </CardFooter>
      </Card>
    </div>
  )
}
