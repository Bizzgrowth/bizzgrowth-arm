import {
  type DataImport,
  IMPORT_FIELDS,
  type ImportField,
  type ImportMapping,
  type ImportPreview,
} from '@inmobiliaria/contracts'
import { ArrowRight, Loader2, Sparkles } from 'lucide-react'
import { useId } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { isApiError } from '@/lib/api-client'
import { toast } from '@/lib/toast'
import { useCancelImport, usePreviewImport } from '../api'

const NONE = 'none'

/** Paso 2: qué columna del archivo es cada dato (viene mapeado por encabezado; editable). */
export function MappingStep({
  imp,
  mapping,
  onChange,
  onRestart,
  onPreviewed,
}: {
  imp: DataImport
  mapping: ImportMapping
  onChange: (mapping: ImportMapping) => void
  onRestart: () => void
  onPreviewed: (preview: ImportPreview) => void
}) {
  const preview = usePreviewImport(imp.id)
  const cancel = useCancelImport(imp.id)
  const fields = IMPORT_FIELDS[imp.entity]
  const used = new Set(Object.values(mapping).filter((v): v is number => v !== null))
  const auto = fields.filter((f) => imp.mapping[f.key] !== null && imp.mapping[f.key] !== undefined)
  const unused = imp.headers.filter((_, i) => !used.has(i))
  const missing = fields.filter((f) => f.required && (mapping[f.key] ?? null) === null)
  const baseId = useId()

  const review = () =>
    preview.mutate(mapping, {
      onSuccess: onPreviewed,
      onError: (e) => toast.error(isApiError(e) ? e.message : 'No se pudo revisar el archivo'),
    })

  return (
    <Card>
      <CardHeader>
        <CardTitle>Relaciona las columnas de tu archivo</CardTitle>
        <CardDescription>
          <Sparkles className="me-1 inline size-3.5 text-primary" aria-hidden="true" />
          Reconocimos {auto.length} de {fields.length} datos por el nombre de la columna en{' '}
          <span className="font-medium text-foreground">{imp.fileName}</span> (
          {imp.totalRows.toLocaleString('es-CO')} filas). Revisa y corrige lo que haga falta.
        </CardDescription>
      </CardHeader>

      {(
        [
          ['Obligatorios', fields.filter((f) => f.required)],
          ['Opcionales', fields.filter((f) => !f.required)],
        ] as const
      ).map(([title, group]) => (
        <section key={title} aria-label={title} className="grid gap-4 border-t px-5 pt-5">
          <h4 className="font-semibold text-muted-foreground text-xs uppercase tracking-wider">
            {title}
          </h4>
          <div className="grid gap-x-5 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">
            {group.map((f) => (
              <FieldMapper
                key={f.key}
                field={f}
                imp={imp}
                column={mapping[f.key] ?? null}
                labelId={`${baseId}-${f.key}`}
                onChange={(col) => onChange({ ...mapping, [f.key]: col })}
              />
            ))}
          </div>
        </section>
      ))}

      {unused.length > 0 && (
        <p className="px-5 text-muted-foreground text-sm">
          No se importan: {unused.map((h) => `«${h}»`).join(', ')}.
        </p>
      )}

      <CardFooter className="flex-col-reverse gap-2 sm:flex-row sm:justify-between">
        <Button
          variant="ghost"
          className="w-full sm:w-auto"
          disabled={cancel.isPending}
          onClick={() => cancel.mutate(undefined, { onSettled: onRestart })}
        >
          Elegir otro archivo
        </Button>
        <Button
          className="w-full sm:w-auto"
          disabled={preview.isPending}
          onClick={review}
          aria-describedby={missing.length ? `${baseId}-missing` : undefined}
        >
          {preview.isPending ? (
            <Loader2 className="animate-spin" aria-hidden="true" />
          ) : (
            <ArrowRight aria-hidden="true" />
          )}
          Revisar {imp.totalRows.toLocaleString('es-CO')} filas
        </Button>
      </CardFooter>
      {missing.length > 0 && (
        <p id={`${baseId}-missing`} className="-mt-3 px-5 text-end text-destructive text-xs">
          Falta asignar: {missing.map((f) => f.label).join(', ')}
        </p>
      )}
    </Card>
  )
}

/** Un dato a importar: su columna del archivo y un ejemplo (o la nota de formato). */
function FieldMapper({
  field,
  imp,
  column,
  labelId,
  onChange,
}: {
  field: ImportField
  imp: DataImport
  column: number | null
  labelId: string
  onChange: (column: number | null) => void
}) {
  const sample = column === null ? null : imp.sample.find((r) => r[column]?.trim())?.[column]
  return (
    <div className="grid min-w-0 content-start gap-1.5">
      <span id={labelId} className="flex min-h-6 flex-wrap items-center gap-2 font-medium text-sm">
        {field.label}
      </span>
      <Select
        value={column === null ? NONE : String(column)}
        onValueChange={(v) => onChange(v === NONE ? null : Number(v))}
      >
        <SelectTrigger
          aria-labelledby={labelId}
          aria-invalid={field.required && column === null ? true : undefined}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>No importar</SelectItem>
          {imp.headers.map((h, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: la columna ES su posición (los encabezados pueden repetirse)
            <SelectItem key={i} value={String(i)}>
              {h || `Columna ${i + 1}`}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="line-clamp-2 text-muted-foreground text-xs" title={sample ?? field.hint}>
        {sample ? (
          <>
            Ej.: <span className="text-foreground">{sample}</span>
          </>
        ) : (
          (field.hint ?? (column === null ? 'No se importa' : 'Sin datos en la muestra'))
        )}
      </p>
    </div>
  )
}
