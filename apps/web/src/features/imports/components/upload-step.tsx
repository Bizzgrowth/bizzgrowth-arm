import {
  type DataImport,
  IMPORT_FIELDS,
  IMPORT_MAX_BYTES,
  IMPORT_MAX_ROWS,
  type ImportEntity,
} from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { FileSpreadsheet, FileText, Loader2, UploadCloud } from 'lucide-react'
import { type DragEvent, useId, useRef, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { isApiError } from '@/lib/api-client'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { downloadFile, recentImportsQuery, templatePath, useUploadImport } from '../api'
import { ENTITY_COPY } from '../search'
import { RecentImports } from './recent-imports'

const ACCEPT =
  '.csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

const NOTES = [
  'Dinero en pesos colombianos (COP): 350000000 o $ 350.000.000.',
  'Sí/No en las columnas de verdadero o falso; listas separadas por coma.',
  'Los nombres de las columnas pueden ser otros: en el siguiente paso eliges cuál es cuál.',
]

/** Paso 1: subir el archivo (arrastrar o elegir) y descargar plantillas. */
export function UploadStep({
  entity,
  onUploaded,
  onOpen,
}: {
  entity: ImportEntity
  onUploaded: (imp: DataImport) => void
  onOpen: (imp: DataImport) => void
}) {
  const upload = useUploadImport()
  const recent = useQuery(recentImportsQuery(entity))
  const input = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const hintId = useId()
  const copy = ENTITY_COPY[entity]
  const required = IMPORT_FIELDS[entity].filter((f) => f.required).map((f) => f.label)

  const send = (file: File | undefined) => {
    if (!file || upload.isPending) return
    setError(null)
    if (file.size > IMPORT_MAX_BYTES) {
      setError('El archivo supera el máximo de 10 MB. Divídelo en partes más pequeñas.')
      return
    }
    upload.mutate(
      { entity, file },
      {
        onSuccess: onUploaded,
        onError: (e) =>
          setError(isApiError(e) ? e.message : 'No pudimos subir el archivo. Intenta de nuevo.'),
      },
    )
  }

  const onDrop = (e: DragEvent<HTMLElement>) => {
    e.preventDefault()
    setDragging(false)
    send(e.dataTransfer.files[0])
  }

  const template = (format: 'csv' | 'xlsx') =>
    downloadFile(templatePath(entity, format), `plantilla-${copy.plural}.${format}`).catch(() =>
      toast.error('No se pudo descargar la plantilla'),
    )

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
      <Card className="py-0">
        <label
          onDragOver={(e) => {
            e.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={cn(
            'group relative m-2 grid min-h-72 flex-1 cursor-pointer place-items-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition-[border-color,background-color] duration-200',
            'focus-within:border-primary focus-within:ring-[3px] focus-within:ring-ring/20',
            dragging
              ? 'border-primary bg-primary/5'
              : 'border-border hover:border-primary/50 hover:bg-muted/40',
            upload.isPending && 'pointer-events-none opacity-70',
          )}
        >
          <input
            ref={input}
            type="file"
            accept={ACCEPT}
            className="sr-only"
            aria-describedby={hintId}
            onChange={(e) => {
              send(e.target.files?.[0])
              e.target.value = ''
            }}
          />
          <div className="grid justify-items-center gap-3">
            <span className="grid size-14 place-items-center rounded-2xl bg-primary/10 text-primary transition-transform duration-300 group-hover:-translate-y-0.5">
              {upload.isPending ? (
                <Loader2 className="size-7 animate-spin" aria-hidden="true" />
              ) : (
                <UploadCloud className="size-7" aria-hidden="true" />
              )}
            </span>
            <span className="font-display font-semibold text-lg">
              {upload.isPending ? (
                'Leyendo el archivo…'
              ) : (
                <>
                  <span className="hidden sm:inline">Arrastra tu archivo aquí</span>
                  <span className="sm:hidden">Sube tu archivo</span>
                </>
              )}
            </span>
            <span id={hintId} className="max-w-sm text-muted-foreground text-sm">
              CSV o Excel (.xlsx) con una fila de encabezados. Máximo 10 MB y{' '}
              {IMPORT_MAX_ROWS.toLocaleString('es-CO')} filas.
            </span>
            <span className="mt-1 inline-flex h-10 items-center rounded-lg bg-primary px-4 font-medium text-primary-foreground text-sm shadow-sm">
              Elegir archivo
            </span>
          </div>
        </label>
        {error && (
          <p
            role="alert"
            className="mx-4 mb-4 rounded-lg bg-destructive/10 px-3 py-2 text-destructive text-sm"
          >
            {error}
          </p>
        )}
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Plantillas</CardTitle>
          <CardDescription>
            Con los encabezados en español, una fila de ejemplo y, en Excel, una hoja de
            instrucciones.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" onClick={() => void template('xlsx')}>
              <FileSpreadsheet aria-hidden="true" />
              Excel
            </Button>
            <Button variant="outline" onClick={() => void template('csv')}>
              <FileText aria-hidden="true" />
              CSV
            </Button>
          </div>
          <div className="grid gap-2">
            <p className="font-medium text-sm">Columnas obligatorias</p>
            <div className="flex flex-wrap gap-1.5">
              {required.map((label) => (
                <Badge key={label} variant="soft">
                  {label}
                </Badge>
              ))}
            </div>
          </div>
          <ul className="grid gap-1.5 text-muted-foreground text-sm">
            {NOTES.map((n) => (
              <li key={n} className="flex gap-2">
                <span aria-hidden="true" className="mt-2 size-1 shrink-0 rounded-full bg-primary" />
                {n}
              </li>
            ))}
            {entity === 'properties' && (
              <li className="flex gap-2">
                <span aria-hidden="true" className="mt-2 size-1 shrink-0 rounded-full bg-primary" />
                Las fotos y los videos no se importan: súbelos después en cada propiedad.
              </li>
            )}
          </ul>
        </CardContent>
      </Card>

      {recent.data && recent.data.length > 0 && (
        <div className="lg:col-span-2">
          <RecentImports items={recent.data} onOpen={onOpen} />
        </div>
      )}
    </div>
  )
}
