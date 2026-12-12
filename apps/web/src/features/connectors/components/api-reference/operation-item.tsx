import {
  type PublicApiOperation,
  publicApiBodySchema,
  publicApiCurl,
  publicApiFetch,
} from '@inmobiliaria/contracts'
import { ChevronDown } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { useState } from 'react'
import { CopyButton } from '@/components/shared/copy-button'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'
import { ease } from '@/motion/presets'
import { type Field, fieldsOf } from './schema-fields'

/* Una operación de la referencia: cabecera plegable y, abierta, campos, respuestas y ejemplos. */

const METHOD_STYLES: Record<PublicApiOperation['method'], string> = {
  GET: 'bg-info/12 text-info',
  POST: 'bg-success/12 text-success',
  PATCH: 'bg-warning/15 text-warning-foreground dark:text-warning',
  PUT: 'bg-warning/15 text-warning-foreground dark:text-warning',
  DELETE: 'bg-destructive/10 text-destructive',
}

const Caption = ({ children }: { children: string }) => (
  <p className="font-medium text-muted-foreground text-xs uppercase tracking-wide">{children}</p>
)

function FieldTable({ title, fields }: { title: string; fields: Field[] }) {
  if (!fields.length) return null
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
      <Caption>{title}</Caption>
      <ul className="grid grid-cols-[minmax(0,1fr)] divide-y rounded-lg border text-xs">
        {fields.map((f) => (
          <li
            key={f.name}
            className="grid grid-cols-[minmax(0,1fr)] gap-0.5 px-3 py-2 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)]"
          >
            <span className="break-all font-medium font-mono">
              {f.name}
              {f.required && (
                <span className="text-destructive" title="Obligatorio">
                  {' '}
                  *
                </span>
              )}
            </span>
            <span className="min-w-0 break-words text-muted-foreground">
              <code className="font-mono">{f.type}</code>
              {f.hint && <span className="block">{f.hint}</span>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Respuestas: éxito, deduplicado y los errores propios de la operación. */
function Responses({ op }: { op: PublicApiOperation }) {
  const rows: { code: string; text: string; ok?: boolean }[] = [
    {
      code: String(op.status ?? 200),
      text: op.status === 201 ? 'Creado: devuelve el recurso.' : 'Éxito.',
      ok: true,
    },
    ...(op.deduplicated ? [{ code: '200', text: op.deduplicated, ok: true }] : []),
    ...(op.errors ?? []).map((e) => ({ code: `${e.status} ${e.code}`, text: e.description })),
  ]
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
      <Caption>Respuestas</Caption>
      <ul className="grid grid-cols-[minmax(0,1fr)] divide-y rounded-lg border text-xs">
        {rows.map((r) => (
          <li
            key={`${r.code}-${r.text}`}
            className="grid grid-cols-[minmax(0,1fr)] gap-0.5 px-3 py-2 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)]"
          >
            <code
              className={cn(
                'font-medium font-mono',
                r.ok ? 'text-success' : 'text-warning-foreground dark:text-warning',
              )}
            >
              {r.code}
            </code>
            <span className="min-w-0 text-muted-foreground">{r.text}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function CodeSample({ code, label }: { code: string; label: string }) {
  return (
    <div className="relative">
      <pre className="max-h-80 overflow-auto rounded-lg bg-muted py-2.5 pr-12 pl-3 font-mono text-xs leading-relaxed">
        {code}
      </pre>
      <CopyButton
        value={code}
        label={label}
        size="icon-sm"
        className="absolute top-1.5 right-1.5"
      />
    </div>
  )
}

export function OperationItem({ op, base }: { op: PublicApiOperation; base: string }) {
  const [open, setOpen] = useState(false)
  const params = op.path.match(/\{[^}]+\}/g)?.map((p) => ({
    name: p.slice(1, -1),
    type: 'string (uuid)',
    required: true,
    hint: null,
  }))
  return (
    <li className="rounded-xl border bg-card">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
      >
        <span
          className={cn(
            'w-14 shrink-0 rounded-md px-1.5 py-0.5 text-center font-mono font-semibold text-[0.6875rem]',
            METHOD_STYLES[op.method],
          )}
        >
          {op.method}
        </span>
        <span className="grid min-w-0 flex-1 gap-0.5">
          <code className="truncate font-mono text-xs">{op.path}</code>
          <span className="truncate text-muted-foreground text-xs">{op.summary}</span>
        </span>
        <Badge variant={op.scope === 'read' ? 'secondary' : 'outline'} className="hidden sm:flex">
          {op.scope === 'read' ? 'Lectura' : 'Escritura'}
        </Badge>
        <ChevronDown
          aria-hidden="true"
          className={cn('size-4 shrink-0 transition-transform duration-200', open && 'rotate-180')}
        />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <m.div
            initial={{ height: 0, opacity: 0 }}
            animate={{
              height: 'auto',
              opacity: 1,
              transition: { duration: 0.22, ease: ease.outExpo },
            }}
            exit={{ height: 0, opacity: 0, transition: { duration: 0.15 } }}
            className="overflow-hidden"
          >
            <div className="grid grid-cols-[minmax(0,1fr)] min-w-0 gap-3 border-t px-3 py-3">
              {op.description && <p className="text-muted-foreground text-sm">{op.description}</p>}
              <FieldTable title="Parámetros de ruta" fields={params ?? []} />
              <FieldTable title="Parámetros de consulta" fields={fieldsOf(op.query)} />
              <FieldTable title="Cuerpo (JSON)" fields={fieldsOf(publicApiBodySchema(op))} />
              <Responses op={op} />
              <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
                <Caption>Ejemplo</Caption>
                <Tabs defaultValue="curl" className="gap-2">
                  <TabsList aria-label={`Lenguaje del ejemplo de ${op.summary}`}>
                    <TabsTrigger value="curl">curl</TabsTrigger>
                    <TabsTrigger value="js">JavaScript</TabsTrigger>
                  </TabsList>
                  <TabsContent value="curl">
                    <CodeSample
                      code={publicApiCurl(op, base)}
                      label={`Copiar ejemplo de ${op.summary}`}
                    />
                  </TabsContent>
                  <TabsContent value="js">
                    <CodeSample
                      code={publicApiFetch(op, base)}
                      label={`Copiar ejemplo en JavaScript de ${op.summary}`}
                    />
                  </TabsContent>
                </Tabs>
              </div>
            </div>
          </m.div>
        )}
      </AnimatePresence>
    </li>
  )
}
