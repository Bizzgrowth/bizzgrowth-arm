import type { AssistantTestTarget, KnowledgeMatch } from '@inmobiliaria/contracts'
import { BookOpen, FileText, Search } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { useId, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { useSearchTest } from '../api'

const pct = (n: number) => `${Math.round(n * 100)} %`

/** Por qué apareció cada fragmento en la búsqueda híbrida. */
const MATCH_LABEL: Record<KnowledgeMatch, string> = {
  both: 'Significado y palabras',
  vector: 'Por significado',
  text: 'Por palabras',
}

/**
 * «Probar la búsqueda en el conocimiento»: qué fragmentos de tus documentos leería el asistente
 * para una pregunta, con su parecido y si caben en el contexto. Sin `<form>` propio: también vive
 * dentro del formulario del nodo Conocimiento (Enter busca sin guardar el nodo).
 */
export function KnowledgeSearchTest({
  config = 'draft',
  compact = false,
}: {
  config?: AssistantTestTarget
  compact?: boolean
}) {
  const id = useId()
  const [query, setQuery] = useState('')
  const search = useSearchTest()
  const run = () => {
    if (query.trim().length >= 2) search.mutate({ query: query.trim(), config })
  }
  const data = search.data
  return (
    <section
      aria-labelledby={`${id}-title`}
      className={cn('grid gap-3 rounded-2xl border bg-card p-4', compact && 'bg-muted/20')}
    >
      <div className="flex items-start gap-2.5">
        <BookOpen className="mt-0.5 size-4.5 shrink-0 text-info" aria-hidden="true" />
        <div className="grid gap-0.5">
          <h3 id={`${id}-title`} className="font-semibold text-sm">
            Probar la búsqueda en tus documentos
          </h3>
          <p className="text-muted-foreground text-xs">
            Escribe una pregunta de un cliente y mira qué leería el Empleado IA
            {config === 'draft' ? ' con el borrador guardado' : ''}.
          </p>
        </div>
      </div>
      <div className="flex gap-2">
        <Input
          aria-label="Pregunta de prueba"
          placeholder="Ej.: ¿Qué documentos piden para arrendar?"
          value={query}
          maxLength={500}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              run()
            }
          }}
        />
        <Button
          type="button"
          variant="outline"
          onClick={run}
          loading={search.isPending}
          disabled={query.trim().length < 2}
        >
          <Search />
          Buscar
        </Button>
      </div>
      {search.isError && (
        <p role="alert" className="font-medium text-destructive text-xs">
          {search.error instanceof Error ? search.error.message : 'No se pudo buscar'}
        </p>
      )}
      <AnimatePresence mode="wait">
        {data && (
          <m.div
            key={`${data.results.length}-${data.usedChars}`}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="grid gap-2"
            aria-live="polite"
          >
            {!data.enabled ? (
              <p className="rounded-xl bg-muted/60 px-3 py-2 text-muted-foreground text-xs">
                El paso Conocimiento está apagado en esta configuración: el Empleado IA no lee tus
                documentos.
              </p>
            ) : (
              <p className="text-muted-foreground text-xs">
                {data.results.length === 0
                  ? 'No encontró nada parecido. Prueba otra pregunta o una precisión más amplia.'
                  : `Usaría ${data.results.filter((r) => r.used).length} de ${data.results.length} fragmentos (${data.usedChars.toLocaleString('es-CO')} de ${data.maxContextChars.toLocaleString('es-CO')} caracteres). Parecido mínimo: ${pct(data.threshold)}.`}
              </p>
            )}
            <ul className="grid gap-2">
              {data.results.map((r, i) => (
                <li
                  // biome-ignore lint/suspicious/noArrayIndexKey: un documento puede repetir fragmentos
                  key={`${r.documentId}-${i}`}
                  className={cn('grid gap-1.5 rounded-xl border p-3', !r.used && 'opacity-60')}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5 font-medium text-xs">
                      <FileText
                        className="size-3.5 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <span className="truncate">{r.documentName}</span>
                    </span>
                    <span className="flex flex-wrap items-center gap-1.5">
                      {r.match && (
                        <Badge variant="outline" data-knowledge-match={r.match}>
                          {MATCH_LABEL[r.match]}
                        </Badge>
                      )}
                      <Badge variant="outline" className="tabular-nums">
                        Parecido {pct(r.similarity)}
                      </Badge>
                      <Badge variant={r.used ? 'success' : 'secondary'}>
                        {r.used ? 'Lo usaría' : 'No cabe'}
                      </Badge>
                    </span>
                  </div>
                  <p className="line-clamp-3 whitespace-pre-line text-muted-foreground text-xs leading-relaxed">
                    {r.content}
                  </p>
                </li>
              ))}
            </ul>
          </m.div>
        )}
      </AnimatePresence>
    </section>
  )
}
